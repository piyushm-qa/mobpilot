/**
 * The one place that talks to SQLite. It uses Node's built-in `node:sqlite` (Electron 44 ships Node 24, which
 * has it), so MobPilot needs no native module. Everything else in this package goes through `MemoryDb`, so moving
 * to another driver (better-sqlite3) is a change to this file only.
 */
import type { DatabaseSync, StatementSync } from 'node:sqlite';

export type SqlValue = string | number | bigint | null | Uint8Array;
/** `undefined` is written as NULL. */
export type SqlParam = SqlValue | undefined | boolean;

export interface MemoryDb {
  exec(sql: string): void;
  run(sql: string, ...params: SqlParam[]): { changes: number; lastInsertRowid: number };
  get<T>(sql: string, ...params: SqlParam[]): T | undefined;
  all<T>(sql: string, ...params: SqlParam[]): T[];
  /** Runs `fn` in one transaction (nested calls join the outer one). */
  tx<T>(fn: () => T): T;
  close(): void;
}

/** Why memory can't run on this computer, or null when it can. */
export class MemoryUnavailable extends Error {}

const value = (p: SqlParam): SqlValue => (p === undefined ? null : typeof p === 'boolean' ? (p ? 1 : 0) : p);

function loadSqlite(): typeof import('node:sqlite') {
  // getBuiltinModule returns undefined instead of throwing when this Node has no SQLite.
  const mod = typeof process.getBuiltinModule === 'function' ? process.getBuiltinModule('node:sqlite') : undefined;
  if (!mod?.DatabaseSync) throw new MemoryUnavailable('This version of MobPilot has no built-in SQLite.');
  return mod;
}

/** Opens (or creates) the database file. `:memory:` for tests. Throws MemoryUnavailable when SQLite or FTS5 is missing. */
export function openSqlite(file: string): MemoryDb {
  const { DatabaseSync } = loadSqlite();
  let db: DatabaseSync;
  try {
    db = new DatabaseSync(file, { enableForeignKeyConstraints: true });
  } catch (e) {
    throw new MemoryUnavailable(`The memory file could not be opened: ${(e as Error).message}`);
  }
  try {
    if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
    // secure_delete: deleted rows are overwritten with zeros, so forgotten text does not stay readable in the file.
    db.exec('PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 3000; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON');
    const options = (db.prepare('PRAGMA compile_options').all() as { compile_options: string }[]).map((r) => r.compile_options);
    if (!options.includes('ENABLE_FTS5')) throw new MemoryUnavailable('This SQLite has no full-text search (FTS5).');
  } catch (e) {
    db.close();
    throw e instanceof MemoryUnavailable ? e : new MemoryUnavailable((e as Error).message);
  }

  const statements = new Map<string, StatementSync>();
  const prepared = (sql: string): StatementSync => {
    let s = statements.get(sql);
    if (!s) {
      s = db.prepare(sql);
      statements.set(sql, s);
    }
    return s;
  };
  let depth = 0;

  return {
    exec: (sql) => db.exec(sql),
    run: (sql, ...params) => {
      const r = prepared(sql).run(...params.map(value));
      return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
    },
    get: <T>(sql: string, ...params: SqlParam[]) => prepared(sql).get(...params.map(value)) as T | undefined,
    all: <T>(sql: string, ...params: SqlParam[]) => prepared(sql).all(...params.map(value)) as T[],
    tx: <T>(fn: () => T): T => {
      if (depth > 0) return fn();
      depth++;
      db.exec('BEGIN IMMEDIATE');
      try {
        const out = fn();
        db.exec('COMMIT');
        return out;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      } finally {
        depth--;
      }
    },
    close: () => {
      statements.clear();
      db.close();
    },
  };
}
