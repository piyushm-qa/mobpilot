import { DataTypes, Sequelize } from "sequelize";
import { EMAIL_TOKEN_PURPOSES, EmailTokenPurpose } from "../helpers/constants";

export type EmailTokenAttributes = {
  id: string;
  user_id: string;
  purpose: EmailTokenPurpose;
  token_hash: string;
  expires_at: Date;
  used_at?: Date | null;
  created_at?: Date;
};

module.exports = (sequelize: Sequelize) => {
  const EmailToken = sequelize.define(
    "EmailToken",
    {
      id: { type: DataTypes.BIGINT, autoIncrement: true, primaryKey: true, allowNull: false },
      user_id: { type: DataTypes.BIGINT, allowNull: false, references: { model: "users", key: "id" } },
      purpose: { type: DataTypes.STRING(20), allowNull: false, validate: { isIn: [EMAIL_TOKEN_PURPOSES as unknown as string[]] } },
      token_hash: { type: DataTypes.STRING(64), allowNull: false },
      expires_at: { type: DataTypes.DATE, allowNull: false },
      used_at: { type: DataTypes.DATE, allowNull: true },
      created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    },
    {
      modelName: "EmailToken",
      tableName: "email_tokens",
      createdAt: "created_at",
      updatedAt: false,
    }
  );

  (EmailToken as any).modelName = "EmailToken";

  (EmailToken as any).associate = (models: any) => {
    EmailToken.belongsTo(models.User, { foreignKey: "user_id", as: "user" });
  };

  return EmailToken;
};
