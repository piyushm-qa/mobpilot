import { DataTypes, Sequelize } from 'sequelize';

export type PermissionAttributes = {
  id: bigint;
  name: string;
  description?: string | null;
  module_id: bigint;
  key: string;
  is_active?: boolean;
  created_by?: bigint | null;
  updated_by?: bigint | null;
  created_at?: string | null;
  updated_at?: string | null;
  deleted_at?: string | null;
};

module.exports = (sequelize: Sequelize) => {
  let Permission = sequelize.define(
    'Permission',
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
      description: {
        type: DataTypes.STRING,
        allowNull: true,
      },
      module_id: {
        type: DataTypes.BIGINT,
        allowNull: false,
        references: {
          model: 'modules',
          key: 'id',
        },
      },
      key: {
        type: DataTypes.STRING,
        allowNull: false,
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
      modelName: 'Permission',
      tableName: 'permissions',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      deletedAt: 'deleted_at',
    },
  );

  (Permission as any).modelName = 'Permission';

  (Permission as any).associate = (models: any) => {
    // Belongs to Module
    Permission.belongsTo(models.Module, {
      foreignKey: 'module_id',
      as: 'module',
    });

    // Many-to-Many with Role through RolePermission
    Permission.belongsToMany(models.Role, {
      through: models.RolePermission,
      foreignKey: 'permission_id',
      otherKey: 'role_id',
      as: 'roles',
    });

    // One-to-Many with RolePermission for direct access
    Permission.hasMany(models.RolePermission, {
      foreignKey: 'permission_id',
      as: 'rolePermissions',
    });

    // Belongs to User (created by)
    Permission.belongsTo(models.User, {
      foreignKey: 'created_by',
      as: 'creator',
    });

    // Belongs to User (updated by)
    Permission.belongsTo(models.User, {
      foreignKey: 'updated_by',
      as: 'updater',
    });
  };
  
  return Permission;
};