import { DataTypes, Sequelize } from "sequelize";

export type LoginThrottleAttributes = {
  id: string;
  user_id: string;
  ip: string;
  failed_count: number;
  first_failed_at?: Date | null;
  locked_until?: Date | null;
};

module.exports = (sequelize: Sequelize) => {
  const LoginThrottle = sequelize.define(
    "LoginThrottle",
    {
      id: { type: DataTypes.BIGINT, autoIncrement: true, primaryKey: true, allowNull: false },
      user_id: { type: DataTypes.BIGINT, allowNull: false, references: { model: "users", key: "id" } },
      ip: { type: DataTypes.STRING(64), allowNull: false },
      failed_count: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      first_failed_at: { type: DataTypes.DATE, allowNull: true },
      locked_until: { type: DataTypes.DATE, allowNull: true },
    },
    {
      modelName: "LoginThrottle",
      tableName: "login_throttles",
      timestamps: false,
      indexes: [{ unique: true, fields: ["user_id", "ip"], name: "login_throttles_user_ip_unique" }],
    }
  );

  (LoginThrottle as any).modelName = "LoginThrottle";

  (LoginThrottle as any).associate = (models: any) => {
    LoginThrottle.belongsTo(models.User, { foreignKey: "user_id", as: "user" });
  };

  return LoginThrottle;
};
