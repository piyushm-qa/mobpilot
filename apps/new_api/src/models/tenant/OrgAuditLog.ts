import { DataTypes, Sequelize } from "sequelize";
import { AUDIT_ACTOR_TYPES, AuditActorType } from "../../helpers/constants";
import { TENANT_PLACEHOLDER_SCHEMA } from "../../utils/tenantContext";

/** The organization's own audit trail (<schema>.audit_logs). Append-only. */
export type OrgAuditLogAttributes = {
  id: string;
  uuid: string;
  chain_key: string;
  actor_type: AuditActorType;
  actor_user_uuid?: string | null;
  action: string;
  target_type?: string | null;
  target_uuid?: string | null;
  ip?: string | null;
  details: Record<string, unknown>;
  created_at: Date;
  prev_hash?: string | null;
  hash: string;
};

module.exports = (sequelize: Sequelize) => {
  const OrgAuditLog = sequelize.define(
    "OrgAuditLog",
    {
      id: { type: DataTypes.BIGINT, autoIncrement: true, primaryKey: true, allowNull: false },
      uuid: { type: DataTypes.UUID, allowNull: false, defaultValue: DataTypes.UUIDV4 },
      chain_key: { type: DataTypes.STRING(40), allowNull: false },
      actor_type: { type: DataTypes.STRING(20), allowNull: false, validate: { isIn: [AUDIT_ACTOR_TYPES as unknown as string[]] } },
      actor_user_uuid: { type: DataTypes.UUID, allowNull: true },
      action: { type: DataTypes.STRING(80), allowNull: false },
      target_type: { type: DataTypes.STRING(40), allowNull: true },
      target_uuid: { type: DataTypes.STRING(64), allowNull: true },
      ip: { type: DataTypes.STRING(64), allowNull: true },
      details: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
      created_at: { type: DataTypes.DATE, allowNull: false },
      prev_hash: { type: DataTypes.STRING(64), allowNull: true },
      hash: { type: DataTypes.STRING(64), allowNull: false },
    },
    {
      modelName: "OrgAuditLog",
      tableName: "audit_logs",
      schema: TENANT_PLACEHOLDER_SCHEMA,
      timestamps: false,
    }
  );

  (OrgAuditLog as any).modelName = "OrgAuditLog";

  return OrgAuditLog;
};
