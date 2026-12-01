import { DataTypes, Sequelize } from 'sequelize';

export type VerificationCodeAttributes = {
  id: bigint;
  user_id: bigint;
  code: string;
  type: string;
  is_used?: boolean;
  expires_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
};

module.exports = (sequelize: Sequelize) => {
  let VerificationCode = sequelize.define(
    'VerificationCode',
    {
      id: {
        type: DataTypes.BIGINT,
        autoIncrement: true,
        primaryKey: true,
        allowNull: false,
      },
      user_id: {
        type: DataTypes.BIGINT,
        allowNull: false,
        references: {
          model: 'users',
          key: 'id',
        },
      },
      code: {
        type: DataTypes.STRING,
        allowNull: false,
      },
      type: {
        type: DataTypes.STRING,
        allowNull: false,
        comment: 'email, password_reset, admin_password_reset, reset_token, admin_reset_token',
      },
      is_used: {
        type: DataTypes.BOOLEAN,
        defaultValue: false,
      },
      expires_at: {
        type: DataTypes.DATE,
        allowNull: true,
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
    },
    {
      modelName: 'VerificationCode',
      tableName: 'verification_codes',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    },
  );

  (VerificationCode as any).modelName = 'VerificationCode';

  (VerificationCode as any).associate = (models: any) => {
    // Many-to-One with User
    VerificationCode.belongsTo(models.User, {
      foreignKey: 'user_id',
      as: 'user',
    });
  };
  
  return VerificationCode;
};