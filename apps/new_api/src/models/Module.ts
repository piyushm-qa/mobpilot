import { DataTypes, Sequelize } from 'sequelize';

export type ModuleAttributes = {
  id: bigint;
  module_order?: number;
  key: string;
  name: string;
  description?: string | null;
  is_active?: boolean;
  created_by?: bigint | null;
  updated_by?: bigint | null;
  created_at?: string | null;
  updated_at?: string | null;
  deleted_at?: string | null;
};

module.exports = (sequelize: Sequelize) => {
  let Module = sequelize.define(
    'Module',
    {
      id: {
        type: DataTypes.BIGINT,
        autoIncrement: true,
        primaryKey: true,
        allowNull: false,
      },
      module_order: {
        type: DataTypes.INTEGER,
        defaultValue: 0,
      },
      key: {
        type: DataTypes.STRING,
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
      modelName: 'Module',
      tableName: 'modules',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      deletedAt: 'deleted_at',
    },
  );

  (Module as any).modelName = 'Module';

  (Module as any).associate = (models: any) => {
    // One-to-Many with Permission
    Module.hasMany(models.Permission, {
      foreignKey: 'module_id',
      as: 'permissions',
    });

    // Belongs to User (created by)
    Module.belongsTo(models.User, {
      foreignKey: 'created_by',
      as: 'creator',
    });

    // Belongs to User (updated by)
    Module.belongsTo(models.User, {
      foreignKey: 'updated_by',
      as: 'updater',
    });
  };
  
  return Module;
};