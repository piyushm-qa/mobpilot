import { DataTypes, Sequelize } from "sequelize";
import { INVITE_STATUSES, InviteStatus } from "../helpers/constants";

export type UserAttributes = {
  id: bigint;
  uuid?: string;
  first_name: string;
  last_name?: string | null;
  email: string;
  email_normalized?: string;
  password: string;
  time_zone?: string;
  email_verified_at?: Date | null;
  terms_version?: string | null;
  terms_accepted_at?: Date | null;
  trial_used_at?: Date | null;
  signup_notice_at?: Date | null;
  password_changed_at?: Date | null;
  last_organization_id?: string | null;
  desktop_access?: boolean;
  /** When an admin first turned on desktop access (null: a self sign-up waiting for approval). */
  desktop_access_at?: Date | null;
  temp_password_expires_at?: Date | null;
  invite_status?: InviteStatus | null;
  invited_at?: Date | null;
  invited_by?: string | null;
  phone?: string | null;
  team?: string | null;
  job_title?: string | null;
  profile_picture?: bigint | null;
  is_active?: boolean;
  is_verified?: boolean;
  is_suspended?: boolean;
  created_at?: string | null;
  updated_at?: string | null;
  deleted_at?: string | null;
};

module.exports = (sequelize: Sequelize) => {
  let User = sequelize.define(
    "User",
    {
      id: {
        type: DataTypes.BIGINT,
        autoIncrement: true,
        primaryKey: true,
        allowNull: false,
      },
      uuid: {
        type: DataTypes.UUID,
        allowNull: false,
        defaultValue: DataTypes.UUIDV4,
      },
      first_name: {
        type: DataTypes.STRING,
        allowNull: false,
      },
      last_name: {
        type: DataTypes.STRING,
        allowNull: true,
      },
      email: {
        type: DataTypes.STRING,
        allowNull: false,
      },
      // Lower-cased email, unique among accounts that are not deleted (partial unique index).
      email_normalized: {
        type: DataTypes.STRING(254),
        allowNull: false,
      },
      password: {
        type: DataTypes.STRING,
        allowNull: false,
      },
      profile_picture: {
        type: DataTypes.BIGINT,
        allowNull: true,
        references: {
          model: "files",
          key: "id",
        },
      },
      is_active: {
        type: DataTypes.BOOLEAN,
        defaultValue: false,
      },
      is_verified: {
        type: DataTypes.BOOLEAN,
        defaultValue: false,
      },
      is_suspended: {
        type: DataTypes.BOOLEAN,
        defaultValue: false,
      },
      time_zone: {
        type: DataTypes.STRING(64),
        allowNull: false,
        defaultValue: "UTC",
      },
      email_verified_at: { type: DataTypes.DATE, allowNull: true },
      terms_version: { type: DataTypes.STRING(32), allowNull: true },
      terms_accepted_at: { type: DataTypes.DATE, allowNull: true },
      trial_used_at: { type: DataTypes.DATE, allowNull: true },
      signup_notice_at: { type: DataTypes.DATE, allowNull: true },
      password_changed_at: { type: DataTypes.DATE, allowNull: true },
      // Desktop accounts the admin adds (migration 20261216000001).
      desktop_access: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      desktop_access_at: { type: DataTypes.DATE, allowNull: true },
      // Set while the password is a temporary one; the person must choose their own first.
      temp_password_expires_at: { type: DataTypes.DATE, allowNull: true },
      invite_status: {
        type: DataTypes.STRING(10),
        allowNull: true,
        validate: { isIn: [INVITE_STATUSES as unknown as string[]] },
      },
      invited_at: { type: DataTypes.DATE, allowNull: true },
      invited_by: { type: DataTypes.BIGINT, allowNull: true, references: { model: "users", key: "id" } },
      phone: { type: DataTypes.STRING(32), allowNull: true },
      team: { type: DataTypes.STRING(80), allowNull: true },
      job_title: { type: DataTypes.STRING(80), allowNull: true },
      last_organization_id: {
        type: DataTypes.BIGINT,
        allowNull: true,
        references: { model: "organizations", key: "id" },
      },
      created_at: {
        allowNull: true,
        type: DataTypes.DATE,
        defaultValue: DataTypes.NOW,
      },
      updated_at: {
        allowNull: true,
        type: DataTypes.DATE,
      },
      deleted_at: {
        allowNull: true,
        type: DataTypes.DATE,
      },
    },
    {
      modelName: "User",
      tableName: "users",
      createdAt: "created_at",
      updatedAt: "updated_at",
      deletedAt: "deleted_at",
    }
  );

  (User as any).modelName = "User";

  (User as any).associate = (models: any) => {
    User.hasMany(models.Membership, { foreignKey: "user_id", as: "memberships" });
    User.hasMany(models.UserSession, { foreignKey: "user_id", as: "sessions" });
    User.belongsTo(models.Organization, { foreignKey: "last_organization_id", as: "lastOrganization" });
    // One-to-Many with File (profile picture)
    User.belongsTo(models.File, {
      foreignKey: "profile_picture",
      as: "profilePicture",
    });

    // Many-to-Many with Role through UserRole
    User.belongsToMany(models.Role, {
      through: models.UserRole,
      foreignKey: "user_id",
      otherKey: "role_id",
      as: "roles",
    });

    // One-to-Many with File (created files)
    User.hasMany(models.File, {
      foreignKey: "created_by",
      as: "createdFiles",
    });

    // Self-referencing associations for created_by and updated_by
    User.hasMany(models.Role, {
      foreignKey: "created_by",
      as: "createdRoles",
    });

    User.hasMany(models.Role, {
      foreignKey: "updated_by",
      as: "updatedRoles",
    });

    User.hasMany(models.Module, {
      foreignKey: "created_by",
      as: "createdModules",
    });

    User.hasMany(models.Module, {
      foreignKey: "updated_by",
      as: "updatedModules",
    });

    User.hasMany(models.Permission, {
      foreignKey: "created_by",
      as: "createdPermissions",
    });

    User.hasMany(models.Permission, {
      foreignKey: "updated_by",
      as: "updatedPermissions",
    });

    User.hasMany(models.UserRole, {
      foreignKey: "created_by",
      as: "createdUserRoles",
    });

    User.hasMany(models.UserRole, {
      foreignKey: "updated_by",
      as: "updatedUserRoles",
    });

    // One-to-Many with VerificationCode
    User.hasMany(models.VerificationCode, {
      foreignKey: "user_id",
      as: "verificationCodes",
    });
  };

  return User;
};
