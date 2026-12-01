import { DataTypes, Sequelize } from "sequelize";
import { TENANT_PLACEHOLDER_SCHEMA } from "../../utils/tenantContext";

/**
 * Organization role (<schema>.roles). The system roles (owner, admin, qa_lead, qa_tester, viewer)
 * match public.memberships.role; is_system marks them so custom roles can be added later.
 */
export type OrgRoleAttributes = {
  id: string;
  key: string;
  name: string;
  description?: string | null;
  is_system?: boolean;
  is_active?: boolean;
  created_by?: string | null;
  updated_by?: string | null;
  created_at?: Date;
  updated_at?: Date;
};

module.exports = (sequelize: Sequelize) => {
  const OrgRole = sequelize.define(
    "OrgRole",
    {
      id: { type: DataTypes.BIGINT, autoIncrement: true, primaryKey: true, allowNull: false },
      key: { type: DataTypes.STRING(20), allowNull: false },
      name: { type: DataTypes.STRING(50), allowNull: false },
      description: { type: DataTypes.STRING(255), allowNull: true },
      is_system: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      is_active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
      created_by: { type: DataTypes.BIGINT, allowNull: true },
      updated_by: { type: DataTypes.BIGINT, allowNull: true },
      created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
      updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    },
    {
      modelName: "OrgRole",
      tableName: "roles",
      schema: TENANT_PLACEHOLDER_SCHEMA,
      createdAt: "created_at",
      updatedAt: "updated_at",
    }
  );

  (OrgRole as any).modelName = "OrgRole";

  (OrgRole as any).associate = (tenant: any) => {
    OrgRole.hasMany(tenant.OrgRolePermission, { foreignKey: "role_id", as: "rolePermissions" });
  };

  return OrgRole;
};
