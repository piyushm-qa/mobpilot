import postgres from "postgres";
import { env } from "./env.ts";

/**
 * The database, through the connection Supabase gives every function (SUPABASE_DB_URL), as the
 * postgres role: it owns MobPilot's tables (row-level security on, no policies, so the project's
 * API keys reach nothing) and may manage the password hashes in auth.users.
 *
 * - prepare: false, so a transaction-mode pooler never sees a named statement.
 * - Big integers (the internal ids) come back as strings; they never leave the server.
 * - Inside a transaction every query goes through its `t`, never `sql`, so one request holds
 *   at most one connection.
 */
export const sql: Db = postgres(env.DB_URL || "postgres://invalid", {
  prepare: false,
  max: 4,
  idle_timeout: 20,
  connect_timeout: 10,
  transform: { undefined: null },
  onnotice: () => undefined,
});

// deno-lint-ignore no-explicit-any
export type Db = any;

/** Runs `fn` in one transaction: it commits when fn returns and rolls back when it throws. */
export const tx = <T>(fn: (t: Db) => Promise<T>): Promise<T> => sql.begin((t: Db) => fn(t)) as Promise<T>;

/** A transaction-scoped advisory lock: serialises the writers of one key (an audit chain, a platform). */
export const advisoryXactLock = async (t: Db, key: string): Promise<void> => {
  await t`select pg_advisory_xact_lock(hashtext(${key}))`;
};

/** Rows changed by an update or delete. */
export const changed = (result: { count?: number }) => Number(result?.count ?? 0);
