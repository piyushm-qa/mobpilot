import { DataTypes, Sequelize } from "sequelize";
import { TENANT_PLACEHOLDER_SCHEMA } from "../../utils/tenantContext";

/** Organization permission (<schema>.permissions), keyed `<module>.<action>`. */
export type OrgPermissionAttributes = {
  id: string;
  module_id: string;
  key: string;
  name: string;
  description?: string | null;
  is_active?: boolean;
  created_at?: Date;
  updated_at?: Date;
};

module.exports = (sequelize: Sequelize) => {
  const OrgPermission = sequelize.define(
    "OrgPermission",
    {
      id: { type: DataTypes.BIGINT, autoIncrement: true, primaryKey: true, allowNull: false },
      module_id: { type: DataTypes.BIGINT, allowNull: false },
      key: { type: DataTypes.STRING(80), allowNull: false },
      name: { type: DataTypes.STRING(100), allowNull: false },
      description: { type: DataTypes.STRING(255), allowNull: true },
      is_active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
      created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
      updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    },
    {
      modelName: "OrgPermission",
      tableName: "permissions",
      schema: TENANT_PLACEHOLDER_SCHEMA,
      createdAt: "created_at",
      updatedAt: "updated_at",
    }
  );

  (OrgPermission as any).modelName = "OrgPermission";

  (OrgPermission as any).associate = (tenant: any) => {
    OrgPermission.belongsTo(tenant.OrgModule, { foreignKey: "module_id", as: "module" });
  };

  return OrgPermission;
};
