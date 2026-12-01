import { DataTypes, Sequelize } from 'sequelize';

export type RoleAttributes = {
  id: bigint;
  name: string;
  key: string;
  description?: string | null;
  is_active?: boolean;
  created_by?: bigint | null;
  updated_by?: bigint | null;
  created_at?: string | null;
  updated_at?: string | null;
  deleted_at?: string | null;
};

module.exports = (sequelize: Sequelize) => {
  let Role = sequelize.define(
    'Role',
    {
      id: {
        type: DataTypes.BIGINT,
        autoIncrement: true,
        primaryKey: true,
        allowNull: false,
      },
      name: {
        type: DataTypes.STRING,
        allowNull: false,
      },
      key: {
        type: DataTypes.STRING,
        allowNull: false,
      },
      description: {
        type: DataTypes.TEXT,
        allowNull: true,
      },
      is_active: {
        type: DataTypes.BOOLEAN,
        defaultValue: true,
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
      modelName: 'Role',
      tableName: 'roles',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      deletedAt: 'deleted_at',
    },
  );

  (Role as any).modelName = 'Role';

  (Role as any).associate = (models: any) => {
    // Many-to-Many with Permission through RolePermission
    Role.belongsToMany(models.Permission, {
      through: models.RolePermission,
      foreignKey: 'role_id',
      otherKey: 'permission_id',
      as: 'permissions',
    });

    // One-to-Many with RolePermission for direct access
    Role.hasMany(models.RolePermission, {
      foreignKey: 'role_id',
      as: 'rolePermissions',
    });

    // Many-to-Many with User through UserRole
    Role.belongsToMany(models.User, {
      through: models.UserRole,
      foreignKey: 'role_id',
      otherKey: 'user_id',
      as: 'users',
    });

    // One-to-Many with UserRole for direct access
    Role.hasMany(models.UserRole, {
      foreignKey: 'role_id',
      as: 'userRoles',
    });

    // Belongs to User (created by)
    Role.belongsTo(models.User, {
      foreignKey: 'created_by',
      as: 'creator',
    });

    // Belongs to User (updated by)
    Role.belongsTo(models.User, {
      foreignKey: 'updated_by',
      as: 'updater',
    });
  };
  
  return Role;
};