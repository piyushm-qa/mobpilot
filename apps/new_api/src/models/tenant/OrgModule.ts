import { DataTypes, Sequelize } from "sequelize";
import { TENANT_PLACEHOLDER_SCHEMA } from "../../utils/tenantContext";

/** Organization RBAC module (<schema>.modules). Bind with tenantModel(db.tenant.OrgModule, schema). */
export type OrgModuleAttributes = {
  id: string;
  key: string;
  name: string;
  description?: string | null;
  module_order?: number;
  is_active?: boolean;
  created_at?: Date;
  updated_at?: Date;
};

module.exports = (sequelize: Sequelize) => {
  const OrgModule = sequelize.define(
    "OrgModule",
    {
      id: { type: DataTypes.BIGINT, autoIncrement: true, primaryKey: true, allowNull: false },
      key: { type: DataTypes.STRING(50), allowNull: false },
      name: { type: DataTypes.STRING(100), allowNull: false },
      description: { type: DataTypes.STRING(255), allowNull: true },
      module_order: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      is_active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
      created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
      updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    },
    {
      modelName: "OrgModule",
      tableName: "modules",
      schema: TENANT_PLACEHOLDER_SCHEMA,
      createdAt: "created_at",
      updatedAt: "updated_at",
    }
  );

  (OrgModule as any).modelName = "OrgModule";

  (OrgModule as any).associate = (tenant: any) => {
    OrgModule.hasMany(tenant.OrgPermission, { foreignKey: "module_id", as: "permissions" });
  };

  return OrgModule;
};
