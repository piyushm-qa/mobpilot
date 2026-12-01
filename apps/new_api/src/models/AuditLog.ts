import { DataTypes, Sequelize } from "sequelize";
import { AUDIT_ACTOR_TYPES, AuditActorType } from "../helpers/constants";

/**
 * Platform audit trail (public.audit_logs). Append-only: the app role may only insert and read.
 * Organization trails use the tenant model of the same shape (src/models/tenant/OrgAuditLog.ts).
 */
export type AuditLogAttributes = {
  id: string;
  uuid: string;
  chain_key: string;
  actor_type: AuditActorType;
  actor_user_uuid?: string | null;
  action: string;
  target_type?: string | null;
  target_uuid?: string | null;
  organization_uuid?: string | null;
  ip?: string | null;
  details: Record<string, unknown>;
  created_at: Date;
  prev_hash?: string | null;
  hash: string;
};

module.exports = (sequelize: Sequelize) => {
  const AuditLog = sequelize.define(
    "AuditLog",
    {
      id: { type: DataTypes.BIGINT, autoIncrement: true, primaryKey: true, allowNull: false },
      uuid: { type: DataTypes.UUID, allowNull: false, defaultValue: DataTypes.UUIDV4 },
      chain_key: { type: DataTypes.STRING(40), allowNull: false },
      actor_type: { type: DataTypes.STRING(20), allowNull: false, validate: { isIn: [AUDIT_ACTOR_TYPES as unknown as string[]] } },
      actor_user_uuid: { type: DataTypes.UUID, allowNull: true },
      action: { type: DataTypes.STRING(80), allowNull: false },
      target_type: { type: DataTypes.STRING(40), allowNull: true },
      target_uuid: { type: DataTypes.STRING(64), allowNull: true },
      organization_uuid: { type: DataTypes.UUID, allowNull: true },
      ip: { type: DataTypes.STRING(64), allowNull: true },
      details: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
      created_at: { type: DataTypes.DATE, allowNull: false },
      prev_hash: { type: DataTypes.STRING(64), allowNull: true },
      hash: { type: DataTypes.STRING(64), allowNull: false },
    },
    {
      modelName: "AuditLog",
      tableName: "audit_logs",
      timestamps: false,
    }
  );

  (AuditLog as any).modelName = "AuditLog";

  return AuditLog;
};
