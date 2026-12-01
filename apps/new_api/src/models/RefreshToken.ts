import { DataTypes, Sequelize } from "sequelize";

export type RefreshTokenAttributes = {
  id: string;
  session_id: string;
  parent_id?: string | null;
  token_hash: string;
  expires_at: Date;
  used_at?: Date | null;
  revoked_at?: Date | null;
  created_at?: Date;
};

module.exports = (sequelize: Sequelize) => {
  const RefreshToken = sequelize.define(
    "RefreshToken",
    {
      id: { type: DataTypes.BIGINT, autoIncrement: true, primaryKey: true, allowNull: false },
      session_id: { type: DataTypes.BIGINT, allowNull: false, references: { model: "user_sessions", key: "id" } },
      parent_id: { type: DataTypes.BIGINT, allowNull: true, references: { model: "refresh_tokens", key: "id" } },
      token_hash: { type: DataTypes.STRING(64), allowNull: false },
      expires_at: { type: DataTypes.DATE, allowNull: false },
      used_at: { type: DataTypes.DATE, allowNull: true },
      revoked_at: { type: DataTypes.DATE, allowNull: true },
      created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    },
    {
      modelName: "RefreshToken",
      tableName: "refresh_tokens",
      createdAt: "created_at",
      updatedAt: false,
    }
  );

  (RefreshToken as any).modelName = "RefreshToken";

  (RefreshToken as any).associate = (models: any) => {
    RefreshToken.belongsTo(models.UserSession, { foreignKey: "session_id", as: "session" });
    RefreshToken.belongsTo(models.RefreshToken, { foreignKey: "parent_id", as: "parent" });
  };

  return RefreshToken;
};
