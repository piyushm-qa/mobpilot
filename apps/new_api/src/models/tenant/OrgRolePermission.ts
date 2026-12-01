import { DataTypes, Sequelize } from "sequelize";
import { ROLE_PERMISSION_SCOPES, RolePermissionScope } from "../../helpers/constants";
import { TENANT_PLACEHOLDER_SCHEMA } from "../../utils/tenantContext";

/** Organization role ↔ permission link (<schema>.role_permissions) with the scope it applies to. */
export type OrgRolePermissionAttributes = {
  id: string;
  role_id: string;
  permission_id: string;
  scope: RolePermissionScope;
  created_at?: Date;
};

module.exports = (sequelize: Sequelize) => {
  const OrgRolePermission = sequelize.define(
    "OrgRolePermission",
    {
      id: { type: DataTypes.BIGINT, autoIncrement: true, primaryKey: true, allowNull: false },
      role_id: { type: DataTypes.BIGINT, allowNull: false },
      permission_id: { type: DataTypes.BIGINT, allowNull: false },
      scope: {
        type: DataTypes.STRING(10),
        allowNull: false,
        defaultValue: "all",
        validate: { isIn: [ROLE_PERMISSION_SCOPES as unknown as string[]] },
      },
      created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    },
    {
      modelName: "OrgRolePermission",
      tableName: "role_permissions",
      schema: TENANT_PLACEHOLDER_SCHEMA,
      createdAt: "created_at",
      updatedAt: false,
    }
  );

  (OrgRolePermission as any).modelName = "OrgRolePermission";

  (OrgRolePermission as any).associate = (tenant: any) => {
    OrgRolePermission.belongsTo(tenant.OrgRole, { foreignKey: "role_id", as: "role" });
    OrgRolePermission.belongsTo(tenant.OrgPermission, { foreignKey: "permission_id", as: "permission" });
  };

  return OrgRolePermission;
};
