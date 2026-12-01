import { DataTypes, Sequelize } from "sequelize";
import { MEMBERSHIP_ROLES, MEMBERSHIP_STATUSES, MembershipRole, MembershipStatus } from "../helpers/constants";

export type MembershipAttributes = {
  id: string;
  organization_id: string;
  user_id: string;
  role: MembershipRole;
  status: MembershipStatus;
  removed_at?: Date | null;
  removed_by?: string | null;
  created_at?: Date;
  updated_at?: Date;
};

module.exports = (sequelize: Sequelize) => {
  const Membership = sequelize.define(
    "Membership",
    {
      id: { type: DataTypes.BIGINT, autoIncrement: true, primaryKey: true, allowNull: false },
      organization_id: { type: DataTypes.BIGINT, allowNull: false, references: { model: "organizations", key: "id" } },
      user_id: { type: DataTypes.BIGINT, allowNull: false, references: { model: "users", key: "id" } },
      role: { type: DataTypes.STRING(20), allowNull: false, validate: { isIn: [MEMBERSHIP_ROLES as unknown as string[]] } },
      status: {
        type: DataTypes.STRING(20),
        allowNull: false,
        defaultValue: "active",
        validate: { isIn: [MEMBERSHIP_STATUSES as unknown as string[]] },
      },
      removed_at: { type: DataTypes.DATE, allowNull: true },
      removed_by: { type: DataTypes.BIGINT, allowNull: true, references: { model: "users", key: "id" } },
      created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
      updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    },
    {
      modelName: "Membership",
      tableName: "memberships",
      createdAt: "created_at",
      updatedAt: "updated_at",
    }
  );

  (Membership as any).modelName = "Membership";

  (Membership as any).associate = (models: any) => {
    Membership.belongsTo(models.Organization, { foreignKey: "organization_id", as: "organization" });
    Membership.belongsTo(models.User, { foreignKey: "user_id", as: "user" });
  };

  return Membership;
};
