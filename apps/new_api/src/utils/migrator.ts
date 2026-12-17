import fs from "fs";
import path from "path";
import { Client } from "pg";
import { Sequelize } from "sequelize";
import envs from "./envConfig";
import { assertSchemaName, quoteIdent } from "./tenantContext";

/**
 * Migration runner for the public schema and for every organization schema.
 *
 *   src/migrations/*.js         public schema (same files and format as sequelize-cli)
 *   src/migrations/tenant/*.js  run once in each organization schema (org_<id>)
 *
 * - Always connects as the schema owner (MIGRATION_DATABASE_URL). The API's own role has no DDL rights.
 * - A tenant run connects with search_path set to that one schema, so an unqualified table can
 *   never land in public. Tenant migrations reference public tables explicitly:
 *   `references: { model: { tableName: "users", schema: "public" }, key: "id" }`.
 * - The migration log is a "SequelizeMeta" table inside each schema (public stays compatible
 *   with sequelize-cli).
 * - Each migration and its log row run in one transaction (a file can opt out by exporting
 *   `transaction: false`, e.g. for CREATE INDEX CONCURRENTLY). Do not open your own transaction
 *   inside a migration.
 * - An advisory lock per schema stops two runs on the same schema at the same time.
 * - After every run, applyGrants() gives the app role data rights only (see APPEND_ONLY_TABLES).
 *
 * Never call this from an HTTP request (.claude/docs/deployment.md:273). It runs from the CLI
 * (src/scripts/db.ts) and from the tenant worker when a new organization schema is created.
 */

export type MigrationTarget = { kind: "public" } | { kind: "tenant"; schema: string };

export const PUBLIC_MIGRATIONS_DIR = path.join(__dirname, "..", "migrations");
export const TENANT_MIGRATIONS_DIR = path.join(PUBLIC_MIGRATIONS_DIR, "tenant");

/** Tables the app role may read and insert into, but never update or delete (audit trails). */
export const APPEND_ONLY_TABLES: Record<MigrationTarget["kind"], string[]> = {
  public: ["audit_logs"],
  tenant: ["audit_logs"],
};

const MIGRATION_FILE = /^\d{14}-[a-z0-9]+(?:-[a-z0-9]+)*\.js$/;
const META_TABLE = '"SequelizeMeta"';

export interface MigrationStatus {
  target: string;
  applied: string[];
  pending: string[];
}

const schemaOf = (target: MigrationTarget) => (target.kind === "public" ? "public" : assertSchemaName(target.schema));
const dirOf = (target: MigrationTarget) => (target.kind === "public" ? PUBLIC_MIGRATIONS_DIR : TENANT_MIGRATIONS_DIR);
export const describeTarget = (target: MigrationTarget) => (target.kind === "public" ? "public" : target.schema);

const ownerUrl = (): string => {
  if (!envs.MIGRATION_DATABASE_URL) {
    throw new Error("MIGRATION_DATABASE_URL is not set (schema owner connection, see .env.example)");
  }
  return envs.MIGRATION_DATABASE_URL;
};

/** TLS for the owner connection, as sequelizeConfig.js sets it for the app (production: verified). */
export const sslOptions = (): Record<string, unknown> => {
  const config = require(path.join(__dirname, "sequelizeConfig.js"))[envs.NODE_ENV];
  return config?.dialectOptions?.ssl ? { ssl: config.dialectOptions.ssl } : {};
};

/** Migration files of a target, in the order they must run. */
export const listMigrations = (target: MigrationTarget): string[] => {
  const dir = dirOf(target);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => MIGRATION_FILE.test(f)).sort();
};

/**
 * Tenant migrations must not create ENUM types: Sequelize puts an enum type in "public" even
 * when the table goes elsewhere, so every organization would share (and fight over) one type.
 * Use STRING(n) plus a CHECK constraint written as raw SQL instead.
 */
export const assertNoEnums = (files: string[], dir: string = TENANT_MIGRATIONS_DIR): void => {
  for (const file of files) {
    const source = fs.readFileSync(path.join(dir, file), "utf8");
    if (/\bENUM\b/.test(source)) {
      throw new Error(
        `Tenant migration ${file} uses ENUM. Use STRING(n) plus a CHECK constraint (raw SQL) in tenant migrations.`
      );
    }
  }
};

/**
 * A short-lived Sequelize instance on one connection (pool max 1), so the raw BEGIN/COMMIT
 * around each migration covers every statement the migration runs.
 */
const connect = (target: MigrationTarget): Sequelize =>
  new Sequelize(ownerUrl(), {
    dialect: "postgres",
    logging: false,
    pool: { max: 1, min: 0, idle: 600_000, acquire: 120_000 },
    dialectOptions: {
      ...sslOptions(),
      ...(target.kind === "tenant" ? { options: `-c search_path=${assertSchemaName(target.schema)}` } : {}),
    },
  });

/** Holds a session-level advisory lock for one schema on its own connection while `fn` runs. */
const withSchemaLock = async <T>(schema: string, fn: () => Promise<T>): Promise<T> => {
  const lock = new Client({ connectionString: ownerUrl(), ...sslOptions() });
  await lock.connect();
  try {
    await lock.query("SELECT pg_advisory_lock(hashtext($1))", [`mobpilot:migrate:${schema}`]);
    return await fn();
  } finally {
    await lock.query("SELECT pg_advisory_unlock(hashtext($1))", [`mobpilot:migrate:${schema}`]).catch(() => undefined);
    await lock.end().catch(() => undefined);
  }
};

const ensureMetaTable = async (sequelize: Sequelize, schema: string) => {
  await sequelize.query(
    `CREATE TABLE IF NOT EXISTS ${quoteIdent(schema)}.${META_TABLE} (name VARCHAR(255) NOT NULL PRIMARY KEY)`
  );
};

const appliedNames = async (sequelize: Sequelize, schema: string): Promise<string[]> => {
  const [rows] = await sequelize.query(`SELECT name FROM ${quoteIdent(schema)}.${META_TABLE} ORDER BY name`);
  return (rows as Array<{ name: string }>).map((r) => r.name);
};

const runInTransaction = async (sequelize: Sequelize, useTransaction: boolean, fn: () => Promise<void>) => {
  if (!useTransaction) return fn();
  await sequelize.query("BEGIN");
  try {
    await fn();
    await sequelize.query("COMMIT");
  } catch (error) {
    await sequelize.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
};

const loadMigration = (target: MigrationTarget, file: string) => {
  const full = path.join(dirOf(target), file);
  delete require.cache[require.resolve(full)];
  const migration = require(full);
  if (typeof migration.up !== "function" || typeof migration.down !== "function") {
    throw new Error(`Migration ${file} must export up() and down()`);
  }
  return migration;
};

/** Gives the app role data rights only, on everything that exists in the schema now and later. */
export const applyGrants = async (target: MigrationTarget): Promise<void> => {
  const role = envs.DB_APP_ROLE;
  const schema = schemaOf(target);
  const client = new Client({ connectionString: ownerUrl(), ...sslOptions() });
  await client.connect();
  try {
    const exists = await client.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [role]);
    if (exists.rowCount === 0) {
      console.warn(`App role ${role} does not exist; grants skipped for ${schema}`);
      return;
    }
    const s = quoteIdent(schema);
    const r = quoteIdent(role);
    const statements = [
      ...(target.kind === "public" ? ["REVOKE CREATE ON SCHEMA public FROM PUBLIC"] : []),
      `GRANT USAGE ON SCHEMA ${s} TO ${r}`,
      `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${s} TO ${r}`,
      `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA ${s} TO ${r}`,
      `ALTER DEFAULT PRIVILEGES IN SCHEMA ${s} GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${r}`,
      `ALTER DEFAULT PRIVILEGES IN SCHEMA ${s} GRANT USAGE, SELECT ON SEQUENCES TO ${r}`,
    ];
    for (const sql of statements) await client.query(sql);
    // The migration log and the audit trails are not the app's to change.
    const { rows } = await client.query(
      "SELECT tablename FROM pg_tables WHERE schemaname = $1 AND tablename = ANY($2::text[])",
      [schema, ["SequelizeMeta", ...APPEND_ONLY_TABLES[target.kind]]]
    );
    for (const { tablename } of rows) {
      const table = `${s}.${quoteIdent(tablename)}`;
      if (tablename === "SequelizeMeta") await client.query(`REVOKE ALL ON ${table} FROM ${r}`);
      else await client.query(`REVOKE UPDATE, DELETE, TRUNCATE ON ${table} FROM ${r}`);
    }
  } finally {
    await client.end();
  }
};

/** Applies every pending migration of a target. Returns the names applied. */
export const migrateUp = async (
  target: MigrationTarget,
  log: (message: string) => void = () => undefined
): Promise<string[]> => {
  const schema = schemaOf(target);
  const files = listMigrations(target);
  if (target.kind === "tenant") assertNoEnums(files);
  const applied: string[] = [];
  await withSchemaLock(schema, async () => {
    const sequelize = connect(target);
    try {
      await ensureMetaTable(sequelize, schema);
      const done = new Set(await appliedNames(sequelize, schema));
      const queryInterface = sequelize.getQueryInterface();
      for (const file of files.filter((f) => !done.has(f))) {
        const migration = loadMigration(target, file);
        await runInTransaction(sequelize, migration.transaction !== false, async () => {
          await migration.up(queryInterface, Sequelize);
          await sequelize.query(`INSERT INTO ${quoteIdent(schema)}.${META_TABLE} (name) VALUES (:name)`, {
            replacements: { name: file },
          });
        });
        applied.push(file);
        log(`${schema}: applied ${file}`);
      }
    } catch (error: any) {
      throw new Error(`Migrating ${schema} failed: ${error?.message ?? error}`);
    } finally {
      await sequelize.close();
    }
  });
  await applyGrants(target);
  return applied;
};

/** Reverts the last `steps` applied migrations of a target. Returns the names reverted. */
export const migrateDown = async (
  target: MigrationTarget,
  steps = 1,
  log: (message: string) => void = () => undefined
): Promise<string[]> => {
  const schema = schemaOf(target);
  const reverted: string[] = [];
  await withSchemaLock(schema, async () => {
    const sequelize = connect(target);
    try {
      await ensureMetaTable(sequelize, schema);
      const done = await appliedNames(sequelize, schema);
      const queryInterface = sequelize.getQueryInterface();
      for (const file of done.slice(-steps).reverse()) {
        const migration = loadMigration(target, file);
        await runInTransaction(sequelize, migration.transaction !== false, async () => {
          await migration.down(queryInterface, Sequelize);
          await sequelize.query(`DELETE FROM ${quoteIdent(schema)}.${META_TABLE} WHERE name = :name`, {
            replacements: { name: file },
          });
        });
        reverted.push(file);
        log(`${schema}: reverted ${file}`);
      }
    } catch (error: any) {
      throw new Error(`Reverting ${schema} failed: ${error?.message ?? error}`);
    } finally {
      await sequelize.close();
    }
  });
  await applyGrants(target);
  return reverted;
};

/** Applied and pending migrations of a target. Does not change anything. */
export const migrationStatus = async (target: MigrationTarget): Promise<MigrationStatus> => {
  const schema = schemaOf(target);
  const files = listMigrations(target);
  const client = new Client({ connectionString: ownerUrl(), ...sslOptions() });
  await client.connect();
  try {
    const table = await client.query("SELECT to_regclass($1) AS t", [`${quoteIdent(schema)}.${META_TABLE}`]);
    const applied = table.rows[0]?.t
      ? (await client.query(`SELECT name FROM ${quoteIdent(schema)}.${META_TABLE} ORDER BY name`)).rows.map((r) => r.name)
      : [];
    const done = new Set(applied);
    return { target: schema, applied, pending: files.filter((f) => !done.has(f)) };
  } finally {
    await client.end();
  }
};

/** Creates an organization schema (owned by the migration role). Idempotent. */
export const createTenantSchema = async (schema: string): Promise<void> => {
  const client = new Client({ connectionString: ownerUrl(), ...sslOptions() });
  await client.connect();
  try {
    await client.query(`CREATE SCHEMA IF NOT EXISTS ${quoteIdent(assertSchemaName(schema))}`);
  } finally {
    await client.end();
  }
};

/**
 * Drops an organization schema and everything in it. Only for a schema whose provisioning failed
 * before the organization was ever ready (it holds no customer data yet), so a retry starts clean.
 */
export const dropTenantSchema = async (schema: string): Promise<void> => {
  const client = new Client({ connectionString: ownerUrl(), ...sslOptions() });
  await client.connect();
  try {
    await client.query(`DROP SCHEMA IF EXISTS ${quoteIdent(assertSchemaName(schema))} CASCADE`);
  } finally {
    await client.end();
  }
};

export const tenantSchemaExists = async (schema: string): Promise<boolean> => {
  const client = new Client({ connectionString: ownerUrl(), ...sslOptions() });
  await client.connect();
  try {
    const { rowCount } = await client.query("SELECT 1 FROM pg_namespace WHERE nspname = $1", [assertSchemaName(schema)]);
    return (rowCount ?? 0) > 0;
  } finally {
    await client.end();
  }
};
