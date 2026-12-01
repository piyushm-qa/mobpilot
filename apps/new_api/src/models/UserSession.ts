import { DataTypes, Sequelize } from "sequelize";
import { SESSION_CLIENTS, SessionClient } from "../helpers/constants";

export type UserSessionAttributes = {
  id: string;
  uuid: string;
  user_id: string;
  client: SessionClient;
  device_name?: string | null;
  ip?: string | null;
  user_agent?: string | null;
  created_at?: Date;
  last_seen_at?: Date;
  absolute_expires_at: Date;
  revoked_at?: Date | null;
  revoked_reason?: string | null;
};

module.exports = (sequelize: Sequelize) => {
  const UserSession = sequelize.define(
    "UserSession",
    {
      id: { type: DataTypes.BIGINT, autoIncrement: true, primaryKey: true, allowNull: false },
      uuid: { type: DataTypes.UUID, allowNull: false, defaultValue: DataTypes.UUIDV4 },
      user_id: { type: DataTypes.BIGINT, allowNull: false, references: { model: "users", key: "id" } },
      client: { type: DataTypes.STRING(10), allowNull: false, validate: { isIn: [SESSION_CLIENTS as unknown as string[]] } },
      device_name: { type: DataTypes.STRING(100), allowNull: true },
      ip: { type: DataTypes.STRING(64), allowNull: true },
      user_agent: { type: DataTypes.STRING(300), allowNull: true },
      created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
      last_seen_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
      absolute_expires_at: { type: DataTypes.DATE, allowNull: false },
      revoked_at: { type: DataTypes.DATE, allowNull: true },
      revoked_reason: { type: DataTypes.STRING(40), allowNull: true },
    },
    {
      modelName: "UserSession",
      tableName: "user_sessions",
      createdAt: "created_at",
      updatedAt: false,
    }
  );

  (UserSession as any).modelName = "UserSession";

  (UserSession as any).associate = (models: any) => {
    UserSession.belongsTo(models.User, { foreignKey: "user_id", as: "user" });
    UserSession.hasMany(models.RefreshToken, { foreignKey: "session_id", as: "refreshTokens" });
  };

  return UserSession;
};
