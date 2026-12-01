import { DataTypes, Sequelize } from 'sequelize';

export type FileAttributes = {
  id: bigint;
  key?: string | null;
  original_name?: string | null;
  mime_type?: string | null;
  type?: string | null;
  reference?: string | null;
  created_by?: bigint | null;
  updated_by?: bigint | null;
  created_at?: string | null;
  updated_at?: string | null;
  deleted_at?: string | null;
};

module.exports = (sequelize: Sequelize) => {
  let File = sequelize.define(
    'File',
    {
      id: {
        type: DataTypes.BIGINT,
        autoIncrement: true,
        primaryKey: true,
        allowNull: false,
      },
      key: {
        type: DataTypes.STRING,
        allowNull: true,
      },
      original_name: {
        type: DataTypes.STRING,
        allowNull: true,
      },
      mime_type: {
        type: DataTypes.STRING,
        allowNull: true,
      },
      type: {
        type: DataTypes.STRING,
        allowNull: true,
      },
      reference: {
        type: DataTypes.STRING,
        allowNull: true,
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
        defaultValue: DataTypes.NOW,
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
      modelName: 'File',
      tableName: 'files',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      deletedAt: 'deleted_at',
    },
  );

  (File as any).modelName = 'File';

  (File as any).associate = (models: any) => {
    // One-to-Many with User (profile pictures)
    File.hasMany(models.User, {
      foreignKey: 'profile_picture',
      as: 'profileUsers',
    });

    // Belongs to User (created by)
    File.belongsTo(models.User, {
      foreignKey: 'created_by',
      as: 'creator',
    });

    // Belongs to User (updated by)
    File.belongsTo(models.User, {
      foreignKey: 'updated_by',
      as: 'updater',
    });
  };
  
  return File;
};