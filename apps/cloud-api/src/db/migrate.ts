import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';

export const MIGRATIONS_DIR = join(import.meta.dirname, '..', '..', 'migrations');

interface Migration {
  version: string;
  file: string;
  sql: string;
  checksum: string;
}

export function loadMigrations(dir = MIGRATIONS_DIR): Migration[] {
  return readdirSync(dir)
    .filter((f) => /^C\d{3}_[a-z0-9_]+\.sql$/.test(f))
    .sort()
    .map((file) => {
      const sql = readFileSync(join(dir, file), 'utf8').replace(/\r\n/g, '\n');
      return {
        version: file.slice(0, 4),
        file,
        sql,
        checksum: createHash('sha256').update(sql).digest('hex'),
      };
    });
}

/**
 * Applies pending migrations in order, each in its own transaction.
 * Refuses to continue when an applied migration's file has changed (checksum mismatch),
 * the same rule as DATABASE_DESIGN section 7. Must run as the owner role.
 */
export async function migrate(connectionString: string, log: (m: string) => void = () => {}): Promise<string[]> {
  const client = new pg.Client({ connectionString });
  await client.connect();
  const applied: string[] = [];
  try {
    await client.query('SELECT pg_advisory_lock(7213001)');
    await client.query(`CREATE TABLE IF NOT EXISTS cloud_schema_migrations (
      version text PRIMARY KEY, file text NOT NULL, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    const { rows } = await client.query<{ version: string; checksum: string }>(
      'SELECT version, checksum FROM cloud_schema_migrations');
    const done = new Map(rows.map((r) => [r.version, r.checksum]));
    for (const m of loadMigrations()) {
      const prev = done.get(m.version);
      if (prev) {
        if (prev !== m.checksum) throw new Error(`Migration ${m.file} was changed after it was applied (checksum mismatch)`);
        continue;
      }
      await client.query('BEGIN');
      try {
        await client.query(m.sql);
        await client.query('INSERT INTO cloud_schema_migrations (version, file, checksum) VALUES ($1, $2, $3)',
          [m.version, m.file, m.checksum]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${m.file} failed: ${(err as Error).message}`);
      }
      applied.push(m.file);
      log(`applied ${m.file}`);
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock(7213001)').catch(() => undefined);
    await client.end();
  }
  return applied;
}
