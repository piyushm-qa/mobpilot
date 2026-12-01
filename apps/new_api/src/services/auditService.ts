import { createHash, randomUUID } from "crypto";
import { Transaction } from "sequelize";
import { db } from "../models";
import { AuditActorType } from "../helpers/constants";
import { createAuditLog, findOneAuditLog } from "../repositories/AuditLogRepository";
import { createOrgAuditLog, findOneOrgAuditLog } from "../repositories/tenant/OrgAuditLogRepository";
import { advisoryXactLock } from "../utils/dbLocks";
import { clock } from "../utils/clock";

export interface AuditEntry {
  actorType: AuditActorType;
  actorUserUuid?: string | null;
  action: string;
  targetType?: string | null;
  targetUuid?: string | null;
  ip?: string | null;
  /** Never put tokens, passwords, links or email contents here. */
  details?: Record<string, unknown>;
}

const PLATFORM_CHAIN = "platform";
const ORG_CHAIN = "org";

const hashOf = (fields: unknown[]) => createHash("sha256").update(JSON.stringify(fields)).digest("hex");

const inTransaction = <T>(transaction: Transaction | undefined, fn: (t: Transaction) => Promise<T>): Promise<T> =>
  transaction ? fn(transaction) : db.sequelize.transaction((t: Transaction) => fn(t));

/**
 * Appends one row to the platform audit trail (public.audit_logs), hash-chained to the previous
 * row. An advisory lock keeps the chain linear when requests write at the same time. Runs in the
 * caller's transaction, so the audit row commits or rolls back with the change it records.
 */
export const writePlatformAudit = (
  entry: AuditEntry & { organizationUuid?: string | null },
  transaction?: Transaction
): Promise<void> =>
  inTransaction(transaction, async (t) => {
    await advisoryXactLock(`audit:${PLATFORM_CHAIN}`, t);
    const prev = await findOneAuditLog({
      where: { chain_key: PLATFORM_CHAIN },
      order: [["id", "DESC"]],
      attributes: ["hash"],
      transaction: t,
    });
    const row = {
      uuid: randomUUID(),
      chain_key: PLATFORM_CHAIN,
      actor_type: entry.actorType,
      actor_user_uuid: entry.actorUserUuid ?? null,
      action: entry.action,
      target_type: entry.targetType ?? null,
      target_uuid: entry.targetUuid ?? null,
      organization_uuid: entry.organizationUuid ?? null,
      ip: entry.ip ?? null,
      details: entry.details ?? {},
      created_at: clock.now(),
      prev_hash: prev?.get("hash") ?? null,
    };
    await createAuditLog({ ...row, hash: hashOf([...Object.values(row)].map((v) => (v instanceof Date ? v.toISOString() : v))) }, { transaction: t });
  });

/** Appends one row to an organization's own audit trail (<schema>.audit_logs). */
export const writeOrgAudit = (schema: string, entry: AuditEntry, transaction?: Transaction): Promise<void> =>
  inTransaction(transaction, async (t) => {
    await advisoryXactLock(`audit:${schema}`, t);
    const prev = await findOneOrgAuditLog(schema, {
      where: { chain_key: ORG_CHAIN },
      order: [["id", "DESC"]],
      attributes: ["hash"],
      transaction: t,
    });
    const row = {
      uuid: randomUUID(),
      chain_key: ORG_CHAIN,
      actor_type: entry.actorType,
      actor_user_uuid: entry.actorUserUuid ?? null,
      action: entry.action,
      target_type: entry.targetType ?? null,
      target_uuid: entry.targetUuid ?? null,
      ip: entry.ip ?? null,
      details: entry.details ?? {},
      created_at: clock.now(),
      prev_hash: prev?.get("hash") ?? null,
    };
    await createOrgAuditLog(schema, { ...row, hash: hashOf([...Object.values(row)].map((v) => (v instanceof Date ? v.toISOString() : v))) }, { transaction: t });
  });
