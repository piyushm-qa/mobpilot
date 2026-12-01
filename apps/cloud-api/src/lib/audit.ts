import { createHash } from 'node:crypto';
import type { Tx } from '../db/pool.js';
import { newId } from './ids.js';

export interface AuditEntry {
  scope: 'org' | 'platform';
  orgId?: string;
  actorUserId?: string;
  actorType: 'user' | 'agent' | 'system' | 'super_admin' | 'anonymous';
  action: string;
  targetType?: string;
  targetId?: string;
  ip?: string;
  /** Never put tokens, passwords or prompt content here. */
  details?: Record<string, unknown>;
}

/**
 * Appends one audit row in the caller's transaction, chained to the previous row of the same chain
 * (`platform` or `org:<id>`). An advisory lock per chain keeps the chain linear under concurrency.
 */
export async function writeAudit(tx: Tx, e: AuditEntry): Promise<void> {
  const chainKey = e.scope === 'org' ? `org:${e.orgId}` : 'platform';
  await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`audit:${chainKey}`]);
  const prev = await tx.query<{ hash: string }>(
    'SELECT hash FROM audit_log WHERE chain_key = $1 ORDER BY seq DESC LIMIT 1', [chainKey]);
  const prevHash = prev.rows[0]?.hash ?? null;
  const id = newId('aud');
  const createdAt = new Date().toISOString();
  const body = JSON.stringify([id, chainKey, e.scope, e.orgId ?? null, e.actorUserId ?? null, e.actorType,
    e.action, e.targetType ?? null, e.targetId ?? null, e.ip ?? null, e.details ?? {}, createdAt, prevHash]);
  const hash = createHash('sha256').update(body).digest('hex');
  await tx.query(
    `INSERT INTO audit_log (id, chain_key, scope, org_id, actor_user_id, actor_type, action, target_type, target_id, ip, details, created_at, prev_hash, hash)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
    [id, chainKey, e.scope, e.orgId ?? null, e.actorUserId ?? null, e.actorType, e.action, e.targetType ?? null,
      e.targetId ?? null, e.ip ?? null, JSON.stringify(e.details ?? {}), createdAt, prevHash, hash],
  );
}
