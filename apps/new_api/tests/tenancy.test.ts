import fs from "fs";
import os from "os";
import path from "path";
import { Client } from "pg";
import { db } from "../src/models";
import { assertNoEnums, migrateDown, migrateUp, migrationStatus, listMigrations } from "../src/utils/migrator";
import { assertSchemaName, tenantModel } from "../src/utils/tenantContext";
import { handleProvisioningJob } from "../src/services/tenantProvisioningService";
import { writeOrgAudit } from "../src/services/auditService";
import { assertOrgPermission } from "../src/services/organizationAccessService";
import { runTenantSeeders, verifyTenantSeeds } from "../src/seeders/tenant";
import { desiredMatrix } from "../src/seeders/tenant/orgRolePermissionSeeder";
import { runPublicSeeders } from "../src/seeders";
import { addSyncLog, queueProcessList } from "../src/helpers/queue";

/** Two provisioned organizations shared by the tests below. */
let schemaA: string;
let schemaB: string;

const newOrganization = async (name: string) => {
  const creator = await db.User.findOne({ order: [["id", "ASC"]] });
  const user =
    creator ??
    (await db.User.create({ first_name: "Owner", email: `${name}@example.test`, email_normalized: `${name}@example.test`, password: "!", is_active: true }));
  const org = await db.Organization.create({ name, slug: `${name}-${Date.now().toString(36)}`, status: "trial", created_by: user.get("id") });
  expect(await handleProvisioningJob({ organization_id: String(org.get("id")) })).toBe("ready");
  return `org_${org.get("id")}`;
};

const asAppRole = async <T>(fn: (c: Client) => Promise<T>) => {
  const c = new Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
};

beforeAll(async () => {
  schemaA = await newOrganization("tenant-a");
  schemaB = await newOrganization("tenant-b");
});

describe("organization schemas", () => {
  it("each organization gets its own schema with every tenant table and its own migration log", async () => {
    for (const schema of [schemaA, schemaB]) {
      const status = await migrationStatus({ kind: "tenant", schema });
      expect(status.pending).toEqual([]);
      expect(status.applied).toEqual(listMigrations({ kind: "tenant", schema }));
    }
    const [rows] = await db.sequelize.query(
      // pg_tables, not information_schema: the app role cannot even see SequelizeMeta there (no grants).
      "SELECT schemaname, string_agg(tablename, ',') AS t FROM pg_tables WHERE schemaname IN (:a, :b) GROUP BY 1",
      { replacements: { a: schemaA, b: schemaB } }
    );
    const tables = (rows as any[]).map((r) => String(r.t).split(",").sort());
    const expected = ["SequelizeMeta", "audit_logs", "modules", "permissions", "role_permissions", "roles"].sort();
    expect(tables).toEqual([expected, expected]);
  });

  it("tenant migrations create nothing in public (no shared ENUM types or tables)", async () => {
    const [rows] = await db.sequelize.query("SELECT typname FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typtype = 'e'");
    expect((rows as any[]).map((r) => r.typname)).toEqual(["enum_queue_logs_status"]);
  });

  it("data written for one organization is invisible to another", async () => {
    await writeOrgAudit(schemaA, { actorType: "system", action: "test.only_in_a" });
    const inA = await tenantModel(db.tenant.OrgAuditLog, schemaA).count({ where: { action: "test.only_in_a" } });
    const inB = await tenantModel(db.tenant.OrgAuditLog, schemaB).count({ where: { action: "test.only_in_a" } });
    expect(inA).toBe(1);
    expect(inB).toBe(0);
  });

  it("a tenant model that was never bound to an organization fails instead of reading public", async () => {
    await expect(db.tenant.OrgRole.findAll()).rejects.toThrow(/tenant_unbound/);
  });

  it("schema names are validated before any use", () => {
    for (const bad of ["public", "org_0", "org_01", "org_1;DROP SCHEMA public", 'org_1"', "ORG_1", "org_", "tenant_unbound", ""]) {
      expect(() => assertSchemaName(bad)).toThrow();
    }
    expect(assertSchemaName("org_42")).toBe("org_42");
  });

  it("the runner refuses a tenant migration that uses ENUM", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tenant-mig-"));
    fs.writeFileSync(path.join(dir, "20990101000000-bad.js"), "module.exports = { up: (q, S) => q.createTable('x', { s: S.ENUM('a') }) };");
    expect(() => assertNoEnums(["20990101000000-bad.js"], dir)).toThrow(/ENUM/);
    expect(() => assertNoEnums(listMigrations({ kind: "tenant", schema: schemaA }))).not.toThrow();
  });

  it("migrating one organization touches only that schema", async () => {
    await migrateDown({ kind: "tenant", schema: schemaA }, 1);
    expect((await migrationStatus({ kind: "tenant", schema: schemaA })).pending).toHaveLength(1);
    expect((await migrationStatus({ kind: "tenant", schema: schemaB })).pending).toHaveLength(0);
    await migrateUp({ kind: "tenant", schema: schemaA });
    expect((await migrationStatus({ kind: "tenant", schema: schemaA })).pending).toHaveLength(0);
  });
});

describe("database privileges of the API role", () => {
  const denied = [
    (s: string) => `DROP TABLE ${s}.roles`,
    (s: string) => `TRUNCATE ${s}.roles`,
    (s: string) => `ALTER TABLE ${s}.roles ADD COLUMN x int`,
    (s: string) => `CREATE TABLE ${s}.evil (id int)`,
    (s: string) => `UPDATE ${s}.audit_logs SET action = 'x'`,
    (s: string) => `DELETE FROM ${s}.audit_logs`,
    (s: string) => `DELETE FROM ${s}."SequelizeMeta"`,
  ];

  it.each([["an organization schema"], ["the public schema"]])("cannot drop, alter, create or rewrite history in %s", async (where) => {
    const schema = where === "the public schema" ? "public" : schemaA;
    await asAppRole(async (c) => {
      for (const sql of denied.map((f) => f(schema))) {
        const statement = schema === "public" ? sql.replace("public.roles", "public.users") : sql;
        await expect(c.query(statement)).rejects.toThrow(/permission denied|must be owner/);
      }
      await expect(c.query("CREATE SCHEMA evil")).rejects.toThrow(/permission denied/);
    });
  });

  it("can still read and write data", async () => {
    await asAppRole(async (c) => {
      expect(Number((await c.query(`SELECT count(*) FROM ${schemaA}.permissions`)).rows[0].count)).toBe(desiredMatrix().length > 0 ? 34 : 0);
      await c.query(`INSERT INTO ${schemaA}.audit_logs (chain_key, actor_type, action, created_at, hash) VALUES ('probe', 'system', 'probe', now(), 'x')`);
    });
  });
});

describe("seeders", () => {
  it("public seeders are safe to run again: nothing changes", async () => {
    const results = await runPublicSeeders();
    for (const r of Object.values(results)) expect(r).toMatchObject({ created: 0, updated: 0, removed: 0 });
  });

  it("a role an admin renamed is kept (seed-if-missing)", async () => {
    await db.Role.update({ name: "Administrators (renamed)" }, { where: { key: "admin" } });
    await runPublicSeeders();
    expect((await db.Role.findOne({ where: { key: "admin" } })).get("name")).toBe("Administrators (renamed)");
  });

  it("organization seeders reproduce the docs matrix exactly and are safe to run again", async () => {
    expect(await verifyTenantSeeds(schemaA)).toEqual([]);
    const again = await runTenantSeeders(schemaA);
    for (const r of Object.values(again)) expect(r).toMatchObject({ created: 0, updated: 0, removed: 0 });
    expect(await tenantModel(db.tenant.OrgRolePermission, schemaA).count()).toBe(desiredMatrix().length);
  });

  it("re-seeding repairs a matrix that drifted", async () => {
    const link = await tenantModel(db.tenant.OrgRolePermission, schemaB).findOne({ where: { scope: "project" } });
    await tenantModel(db.tenant.OrgRolePermission, schemaB).update({ scope: "all" }, { where: { id: link.get("id") } });
    expect((await verifyTenantSeeds(schemaB)).length).toBe(1);
    await runTenantSeeders(schemaB);
    expect(await verifyTenantSeeds(schemaB)).toEqual([]);
  });
});

describe("organization permissions (two-tier RBAC)", () => {
  it("apply the matrix scopes from docs/SaaS/03 §5", async () => {
    await expect(assertOrgPermission({ schema: schemaA, role: "owner" }, "organization.delete")).resolves.toBe("all");
    await expect(assertOrgPermission({ schema: schemaA, role: "admin" }, "organization.delete")).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(assertOrgPermission({ schema: schemaA, role: "qa_lead" }, "test_cases.approve")).rejects.toMatchObject({ statusCode: 403 });
    await expect(assertOrgPermission({ schema: schemaA, role: "qa_lead" }, "test_cases.approve", { isProjectMember: true })).resolves.toBe("project");
    await expect(assertOrgPermission({ schema: schemaA, role: "qa_tester" }, "billing.view_ai_usage", { isOwn: true })).resolves.toBe("own");
    await expect(assertOrgPermission({ schema: schemaA, role: "viewer" }, "reports.view", { isShared: true })).resolves.toBe("shared");
    await expect(assertOrgPermission({ schema: schemaA, role: "viewer" }, "organization.view_settings")).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe("queue logs", () => {
  it("never store an email's contents (reset links stay out of the database)", async () => {
    const link = "http://localhost:5500/reset-password.html#token=SECRETTOKEN123456789012345";
    await addSyncLog(queueProcessList.SEND_MAIL, { email: "someone@example.test", subject: "Reset", context: { buttonLink: link }, templateName: "index" }, "probe-id");
    const row = await db.QueueLog.findOne({ where: { queue_id: "probe-id" } });
    expect(row.get("data")).not.toContain("SECRETTOKEN");
    expect(row.get("data")).not.toContain("someone@");
  });
});

describe("models match the migrations", () => {
  it("every model attribute is a column of its table, and every column is modelled", async () => {
    const problems: string[] = [];
    const check = async (model: any, schema: string) => {
      const [cols] = await db.sequelize.query(
        "SELECT column_name FROM information_schema.columns WHERE table_schema = :schema AND table_name = :table",
        { replacements: { schema, table: model.getTableName().tableName ?? model.getTableName() } }
      );
      const columns = new Set((cols as any[]).map((c) => c.column_name));
      const attributes = new Set(Object.values(model.rawAttributes).map((a: any) => a.field));
      [...attributes].filter((a) => !columns.has(a)).forEach((a) => problems.push(`${model.name}.${a} has no column`));
      [...columns].filter((c) => !attributes.has(c)).forEach((c) => problems.push(`${schema}.${model.getTableName().tableName ?? model.getTableName()}.${c} is not modelled`));
    };
    for (const name of ["User", "EmailToken", "UserSession", "RefreshToken", "LoginThrottle", "Organization", "Membership", "AuditLog"]) {
      await check(db[name], "public");
    }
    for (const model of Object.values(db.tenant)) await check(tenantModel(model, schemaA), schemaA);
    expect(problems).toEqual([]);
  });
});
