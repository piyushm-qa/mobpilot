import { DataTypes, Sequelize } from 'sequelize';

export type RolePermissionAttributes = {
  id: bigint;
  role_id: bigint;
  permission_id: bigint;
};

module.exports = (sequelize: Sequelize) => {
  let RolePermission = sequelize.define(
    'RolePermission',
    {
      id: {
        type: DataTypes.BIGINT,
        autoIncrement: true,
        primaryKey: true,
        allowNull: false,
      },
      role_id: {
        type: DataTypes.BIGINT,
        allowNull: false,
        references: {
          model: 'roles',
          key: 'id',
        },
      },
      permission_id: {
        type: DataTypes.BIGINT,
        allowNull: false,
        references: {
          model: 'permissions',
          key: 'id',
        },
      },
    },
    {
      modelName: 'RolePermission',
      tableName: 'role_permissions',
      timestamps: false,
    },
  );

  (RolePermission as any).modelName = 'RolePermission';

  (RolePermission as any).associate = (models: any) => {
    // Belongs to Role
    RolePermission.belongsTo(models.Role, {
      foreignKey: 'role_id',
      as: 'role',
    });

    // Belongs to Permission
    RolePermission.belongsTo(models.Permission, {
      foreignKey: 'permission_id',
      as: 'permission',
    });
  };
  
  return RolePermission;
};