import { DataTypes, Sequelize } from 'sequelize';

export type UserRoleAttributes = {
  id: bigint;
  user_id: bigint;
  role_id: bigint;
  created_by?: bigint | null;
  updated_by?: bigint | null;
  created_at?: string | null;
  updated_at?: string | null;
  deleted_at?: string | null;
};

module.exports = (sequelize: Sequelize) => {
  let UserRole = sequelize.define(
    'UserRole',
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
      role_id: {
        type: DataTypes.BIGINT,
        allowNull: false,
        references: {
          model: 'roles',
          key: 'id',
        },
      },
      created_by: {
        type: DataTypes.BIGINT,
        allowNull: true,
        references: {
          model: 'users',
          key: 'id',
        },
      },
      updated_by: {
        type: DataTypes.BIGINT,
        allowNull: true,
        references: {
          model: 'users',
          key: 'id',
        },
      },
      created_at: {
        allowNull: true,
        type: DataTypes.DATE,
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
      modelName: 'UserRole',
      tableName: 'user_roles',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      deletedAt: 'deleted_at',
    },
  );

  (UserRole as any).modelName = 'UserRole';

  (UserRole as any).associate = (models: any) => {
    // Belongs to User
    UserRole.belongsTo(models.User, {
      foreignKey: 'user_id',
      as: 'user',
    });

    // Belongs to Role
    UserRole.belongsTo(models.Role, {
      foreignKey: 'role_id',
      as: 'role',
    });

    // Belongs to User (created by)
    UserRole.belongsTo(models.User, {
      foreignKey: 'created_by',
      as: 'creator',
    });

    // Belongs to User (updated by)
    UserRole.belongsTo(models.User, {
      foreignKey: 'updated_by',
      as: 'updater',
    });
  };
  
  return UserRole;
};