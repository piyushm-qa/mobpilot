import path from "path";
import { spawnSync } from "child_process";
import { Client } from "pg";
import { testEnv } from "./testEnv";

/**
 * Once per run: drop every organization schema and the public schema of the TEST database,
 * then build it with the real CLI (`migrate`, then `seed`), exactly as a deployment would.
 * A missing database is a failure, not a skip.
 */
export default async function globalSetup() {
  const env = { ...process.env, ...testEnv() };
  const owner = new Client({ connectionString: env.MIGRATION_DATABASE_URL, connectionTimeoutMillis: 3000 });
  try {
    await owner.connect();
  } catch (error: any) {
    throw new Error(
      `Test database not reachable (${error.message}). Run \`docker compose up -d\` and \`npm run db:init:local\` first.`
    );
  }
  try {
    const { rows } = await owner.query("SELECT nspname FROM pg_namespace WHERE nspname ~ '^org_[0-9]+$' OR nspname = 'tenant_unbound'");
    for (const { nspname } of rows) await owner.query(`DROP SCHEMA "${nspname}" CASCADE`);
    await owner.query("DROP SCHEMA public CASCADE");
    await owner.query("CREATE SCHEMA public");
  } finally {
    await owner.end();
  }
  const root = path.join(__dirname, "..");
  for (const command of ["migrate", "seed"]) {
    const run = spawnSync(
      process.execPath,
      ["-r", "ts-node/register/transpile-only", "-r", "tsconfig-paths/register", "src/scripts/db.ts", command],
      { cwd: root, env, encoding: "utf8" }
    );
    if (run.status !== 0) throw new Error(`npm run ${command} failed for the test database:\n${run.stdout}\n${run.stderr}`);
  }
}
