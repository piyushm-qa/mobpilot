import { advisoryXactLock, type Db, tx } from "../lib/db.ts";
import { sha256 } from "../lib/crypto.ts";
import type { AuditActorType } from "../lib/constants.ts";

export interface AuditEntry {
  actorType: AuditActorType;
  actorUserUuid?: string | null;
  action: string;
  targetType?: string | null;
  targetUuid?: string | null;
  /** The organization the change belongs to, so its own trail can be listed. */
  organizationUuid?: string | null;
  ip?: string | null;
  /** Never put tokens, passwords, links or email contents here. */
  details?: Record<string, unknown>;
}

const PLATFORM_CHAIN = "platform";

/** The value with every object's keys sorted. jsonb stores keys in its own order, so the hash is
 * taken over sorted keys and can be recomputed from the stored row. */
const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object" && !(value instanceof Date)) {
    const object = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(object).sort().map((key) => [key, canonical(object[key])]));
  }
  return value;
};

/**
 * A row's hash: SHA-256 of the JSON array of uuid, chain_key, actor_type, actor_user_uuid, action,
 * target_type, target_uuid, organization_uuid, ip, details (keys sorted), created_at (ISO) and
 * prev_hash, in that order.
 */
const hashOf = (fields: unknown[]) => sha256(JSON.stringify(canonical(fields)));

/**
 * Appends one row to the audit trail (public.audit_logs), hash-chained to the previous row. An
 * advisory lock keeps the chain linear when requests write at the same time. Runs in the caller's
 * transaction, so the audit row commits or rolls back with the change it records.
 */
export const writeAudit = (entry: AuditEntry, t?: Db): Promise<void> => {
  const write = async (db: Db) => {
    await advisoryXactLock(db, `audit:${PLATFORM_CHAIN}`);
    const [prev] = await db`select hash from audit_logs where chain_key = ${PLATFORM_CHAIN} order by id desc limit 1`;
    const row = {
      uuid: crypto.randomUUID(),
      chain_key: PLATFORM_CHAIN,
      actor_type: entry.actorType,
      actor_user_uuid: entry.actorUserUuid ?? null,
      action: entry.action,
      target_type: entry.targetType ?? null,
      target_uuid: entry.targetUuid ?? null,
      organization_uuid: entry.organizationUuid ?? null,
      ip: entry.ip ? String(entry.ip).slice(0, 64) : null,
      details: entry.details ?? {},
      created_at: new Date(),
      prev_hash: (prev?.hash as string | undefined) ?? null,
    };
    const hash = hashOf(Object.values(row).map((v) => (v instanceof Date ? v.toISOString() : v)));
    await db`
      insert into audit_logs (uuid, chain_key, actor_type, actor_user_uuid, action, target_type, target_uuid,
                              organization_uuid, ip, details, created_at, prev_hash, hash)
      values (${row.uuid}, ${row.chain_key}, ${row.actor_type}, ${row.actor_user_uuid}, ${row.action}, ${row.target_type},
              ${row.target_uuid}, ${row.organization_uuid}, ${row.ip}, ${db.json(row.details)}, ${row.created_at}, ${row.prev_hash}, ${hash})`;
  };
  return t ? write(t) : tx(write);
};
