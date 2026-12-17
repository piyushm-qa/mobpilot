/**
 * Database CLI behind the npm scripts (see package.json and readme.md):
 *
 *   migrate | migrate:undo [--steps=n]            public schema
 *   migrate:tenant --org=<uuid|slug|schema|id>    one organization schema
 *   migrate:undo:tenant --org=... [--steps=n]
 *   migrate:tenants                               every ready organization (continues past failures)
 *   migrate:all                                   public, then every ready organization
 *   migrate:status                                applied/pending per schema
 *   seed | seed:tenant --org=... | seed:tenants | seed:all | seed:verify
 *   tenant:provision --org=...                    (re)create an organization schema now
 *   admin:create [--email= --first-name= --last-name= --promote]   the admin panel's super admin
 *   keys:permit [--env=.env] [--force]            make the desktop permit key and write it into the env file
 *
 * Migrations connect as the schema owner (MIGRATION_DATABASE_URL); seeders connect as the app role
 * (DATABASE_URL), the same role the API uses.
 */
import fs from "fs";
import path from "path";
import { Client } from "pg";
import envs from "../utils/envConfig";
import { migrateDown, migrateUp, migrationStatus, MigrationTarget, sslOptions, tenantSchemaExists } from "../utils/migrator";
import { assertSchemaName } from "../utils/tenantContext";

interface OrgRow {
  id: string;
  uuid: string;
  slug: string;
  schema_name: string;
  provisioning_status: string;
}

const args = process.argv.slice(2);
const command = args[0];
const flag = (name: string): string | undefined => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
};
const steps = Number(flag("steps") ?? 1);
const log = (message: string) => console.log(message);

const ownerClient = async () => {
  if (!envs.MIGRATION_DATABASE_URL) throw new Error("MIGRATION_DATABASE_URL is not set (see .env.example)");
  const client = new Client({ connectionString: envs.MIGRATION_DATABASE_URL, ...sslOptions() });
  await client.connect();
  return client;
};

/** Organizations from the public registry. Empty before the registry table exists. */
const listOrganizations = async (onlyReady: boolean): Promise<OrgRow[]> => {
  const client = await ownerClient();
  try {
    const exists = await client.query("SELECT to_regclass('public.organizations') AS t");
    if (!exists.rows[0]?.t) return [];
    const { rows } = await client.query<OrgRow>(
      `SELECT id::text, uuid::text, slug, schema_name, provisioning_status FROM public.organizations
        ${onlyReady ? "WHERE provisioning_status = 'ready'" : ""} ORDER BY id`
    );
    return rows;
  } finally {
    await client.end();
  }
};

const findOrganization = async (ref: string | undefined): Promise<OrgRow> => {
  if (!ref) throw new Error("Pass --org=<uuid|slug|schema|id>");
  const client = await ownerClient();
  try {
    const { rows } = await client.query<OrgRow>(
      `SELECT id::text, uuid::text, slug, schema_name, provisioning_status FROM public.organizations
        WHERE uuid::text = $1 OR slug = $1 OR schema_name = $1 OR id::text = $1`,
      [ref]
    );
    if (rows.length !== 1) throw new Error(`No organization matches "${ref}"`);
    return rows[0];
  } finally {
    await client.end();
  }
};

const tenantTarget = (org: OrgRow): MigrationTarget => ({ kind: "tenant", schema: assertSchemaName(org.schema_name) });

const migrateTenants = async (): Promise<number> => {
  const orgs = await listOrganizations(true);
  let failed = 0;
  for (const org of orgs) {
    try {
      const applied = await migrateUp(tenantTarget(org), log);
      if (!applied.length) log(`${org.schema_name}: up to date`);
    } catch (error: any) {
      failed++;
      console.error(`${org.schema_name} (${org.slug}): ${error.message}`);
    }
  }
  log(`${orgs.length} organization schema(s) checked, ${failed} failed`);
  return failed;
};

const printStatus = async () => {
  const targets: Array<{ target: MigrationTarget; label: string }> = [{ target: { kind: "public" }, label: "public" }];
  for (const org of await listOrganizations(false)) {
    if (await tenantSchemaExists(org.schema_name)) {
      targets.push({ target: tenantTarget(org), label: `${org.schema_name} (${org.slug}, ${org.provisioning_status})` });
    } else {
      log(`${org.schema_name} (${org.slug}, ${org.provisioning_status}): schema not created yet`);
    }
  }
  for (const { target, label } of targets) {
    const s = await migrationStatus(target);
    log(`${label}: ${s.applied.length} applied, ${s.pending.length} pending${s.pending.length ? ` -> ${s.pending.join(", ")}` : ""}`);
  }
};

// Seeders load the models (app role connection) only when a seed command runs.
const withModels = async <T>(fn: (models: any) => Promise<T>): Promise<T> => {
  const models = require("../models");
  await models.connectDB();
  try {
    return await fn(models);
  } finally {
    await models.closeConnectionDB();
  }
};

const seedPublic = async () => {
  const { runPublicSeeders } = require("../seeders");
  const { formatResult } = require("../seeders/helpers");
  const results = await runPublicSeeders();
  Object.entries(results).forEach(([name, r]) => log(formatResult(name, r)));
};

const seedTenant = async (org: OrgRow) => {
  const { runTenantSeeders } = require("../seeders/tenant");
  const { formatResult } = require("../seeders/helpers");
  const results = await runTenantSeeders(assertSchemaName(org.schema_name));
  Object.entries(results).forEach(([name, r]) => log(`${org.schema_name}: ${formatResult(name, r as any)}`));
};

const seedTenants = async (): Promise<number> => {
  let failed = 0;
  const orgs = await listOrganizations(true);
  for (const org of orgs) {
    try {
      await seedTenant(org);
    } catch (error: any) {
      failed++;
      console.error(`${org.schema_name} (${org.slug}): seeding failed: ${error.message}`);
    }
  }
  log(`${orgs.length} organization schema(s) seeded, ${failed} failed`);
  return failed;
};

/** Every checkPermissions("<module>", [...]) used by a route must have an active permission row. */
const permissionKeysUsedByRoutes = (): string[] => {
  const dir = path.join(__dirname, "..", "routes");
  const keys = new Set<string>();
  for (const file of fs.readdirSync(dir).filter((f) => /\.(ts|js)$/.test(f))) {
    const source = fs.readFileSync(path.join(dir, file), "utf8");
    for (const m of source.matchAll(/checkPermissions\(\s*["']([a-z_]+)["']\s*,\s*\[([^\]]*)\]/g)) {
      for (const action of m[2].matchAll(/["']([a-z_]+)["']/g)) keys.add(`${m[1]}.${action[1]}`);
    }
  }
  return [...keys].sort();
};

const verifySeeds = async (models: any): Promise<number> => {
  const problems: string[] = [];
  const { db } = models;
  const used = permissionKeysUsedByRoutes();
  const present = new Set(
    (await db.Permission.findAll({ where: { is_active: true }, attributes: ["key"] })).map((p: any) => p.get("key"))
  );
  used.filter((k) => !present.has(k)).forEach((k) => problems.push(`permission ${k} is used by a route but not seeded`));
  const superAdmin = await db.Role.findOne({ where: { key: "super_admin" }, attributes: ["id"] });
  if (!superAdmin) problems.push("role super_admin is missing");
  else {
    const links = await db.RolePermission.count({ where: { role_id: superAdmin.get("id") } });
    if (links < present.size) problems.push(`super_admin has ${links} of ${present.size} permissions`);
  }
  log(`public: ${used.length} route permission keys checked`);
  for (const org of await listOrganizations(true)) {
    const { verifyTenantSeeds } = require("../seeders/tenant");
    const tenantProblems: string[] = await verifyTenantSeeds(assertSchemaName(org.schema_name));
    tenantProblems.forEach((p) => problems.push(`${org.schema_name}: ${p}`));
  }
  problems.forEach((p) => console.error(`FAIL ${p}`));
  log(problems.length ? `${problems.length} problem(s) found` : "Seed data is complete and consistent");
  return problems.length;
};

const commands: Record<string, () => Promise<number | void>> = {
  migrate: async () => {
    const applied = await migrateUp({ kind: "public" }, log);
    if (!applied.length) log("public: up to date");
  },
  "migrate:undo": async () => {
    await migrateDown({ kind: "public" }, steps, log);
  },
  "migrate:tenant": async () => {
    const org = await findOrganization(flag("org"));
    const applied = await migrateUp(tenantTarget(org), log);
    if (!applied.length) log(`${org.schema_name}: up to date`);
  },
  "migrate:undo:tenant": async () => {
    await migrateDown(tenantTarget(await findOrganization(flag("org"))), steps, log);
  },
  "migrate:tenants": migrateTenants,
  "migrate:all": async () => {
    await commands.migrate();
    return migrateTenants();
  },
  "migrate:status": printStatus,
  seed: () => withModels(seedPublic),
  "seed:tenant": async () => {
    const org = await findOrganization(flag("org"));
    return withModels(() => seedTenant(org));
  },
  "seed:tenants": () => withModels(seedTenants),
  "seed:all": () =>
    withModels(async () => {
      await seedPublic();
      return seedTenants();
    }),
  "seed:verify": () => withModels(verifySeeds),
  "admin:create": () => {
    const { createSuperAdmin } = require("./adminCreate");
    return createSuperAdmin((name: string) => (name === "promote" ? (args.includes("--promote") ? "" : undefined) : flag(name)), log);
  },
  "keys:permit": async () => {
    const { generateKeyPairSync } = require("crypto");
    const file = path.resolve(flag("env") ?? ".env");
    const current = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    const line = current.split(/\r?\n/).find((l: string) => l.startsWith("PERMIT_PRIVATE_KEY="));
    if (line && line.length > "PERMIT_PRIVATE_KEY=".length && !args.includes("--force")) {
      log(`${file} already has a PERMIT_PRIVATE_KEY. Run with --force to replace it (every desktop app must then get the new public key).`);
      return 1;
    }
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const priv = privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
    const pub = publicKey.export({ format: "der", type: "spki" }).toString("base64");
    const next = line
      ? current.replace(/^PERMIT_PRIVATE_KEY=.*$/m, `PERMIT_PRIVATE_KEY=${priv}`)
      : `${current}${current && !current.endsWith("\n") ? "\n" : ""}PERMIT_PRIVATE_KEY=${priv}\n`;
    fs.writeFileSync(file, next, { mode: 0o600 });
    // The private key is written to the file only; the public key is not secret.
    log(`Wrote PERMIT_PRIVATE_KEY to ${file}.`);
    log(`Public key for the desktop build (MOBPILOT_PERMIT_KEYS): ${pub}`);
  },
  "tenant:provision": async () => {
    const org = await findOrganization(flag("org"));
    return withModels(async () => {
      const { provisionOrganizationNow } = require("../services/tenantProvisioningService");
      await provisionOrganizationNow(org.id, log);
    });
  },
};

(async () => {
  const run = command ? commands[command] : undefined;
  if (!run) {
    console.error(`Unknown command "${command ?? ""}". Commands: ${Object.keys(commands).join(", ")}`);
    process.exit(2);
  }
  try {
    const failures = await run();
    process.exit(typeof failures === "number" && failures > 0 ? 1 : 0);
  } catch (error: any) {
    console.error(`${command} failed: ${error?.message ?? error}`);
    process.exit(1);
  }
})();

