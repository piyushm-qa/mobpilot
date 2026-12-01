import pg from 'pg';

export type Db = pg.Pool;
export type Tx = pg.PoolClient;

export function createPool(connectionString: string): Db {
  return new pg.Pool({ connectionString, max: 10, idleTimeoutMillis: 30_000 });
}

/** Who the transaction acts for. Drives the row-level security policies. */
export interface TxScope {
  userId?: string;
  orgId?: string;
}

/**
 * Runs `fn` in one transaction with `app.user_id` and `app.org_id` set for that transaction only
 * (`set_config(..., true)` is transaction-local, so pooled connections never leak a scope).
 */
export async function withTx<T>(db: Db, scope: TxScope, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      "SELECT set_config('app.user_id', $1, true), set_config('app.org_id', $2, true)",
      [scope.userId ?? '', scope.orgId ?? ''],
    );
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** Sets the organization in scope later in a transaction (for example right after creating it). */
export async function setOrgScope(tx: Tx, orgId: string): Promise<void> {
  await tx.query("SELECT set_config('app.org_id', $1, true)", [orgId]);
}
