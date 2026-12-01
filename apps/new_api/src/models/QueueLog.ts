import { DataTypes, Sequelize } from 'sequelize';

export type QueueLogAttributes = {
  id: bigint;
  queue_id?: string | null;
  process_name: string;
  status?: 'INPROCESS' | 'SUCCESS' | 'FAILED';
  data?: string | null;
  error?: string | null;
  started_at?: string | null;
  ended_at?: string | null;
};

module.exports = (sequelize: Sequelize) => {
  let QueueLog = sequelize.define(
    'QueueLog',
    {
      id: {
        type: DataTypes.BIGINT,
        autoIncrement: true,
        primaryKey: true,
        allowNull: false,
      },
      queue_id: {
        type: DataTypes.STRING,
        allowNull: true,
      },
      process_name: {
        type: DataTypes.STRING,
        allowNull: false,
      },
      status: {
        type: DataTypes.ENUM('INPROCESS', 'SUCCESS', 'FAILED'),
        defaultValue: 'INPROCESS',
      },
      data: {
        type: DataTypes.TEXT,
        allowNull: true,
      },
      error: {
        type: DataTypes.TEXT,
        allowNull: true,
      },
      started_at: {
        allowNull: true,
        type: DataTypes.DATE,
        defaultValue: DataTypes.NOW,
      },
      ended_at: {
        allowNull: true,
        type: DataTypes.DATE,
      },
    },
    {
      modelName: 'QueueLog',
      tableName: 'queue_logs',
      timestamps: false,
    },
  );

  (QueueLog as any).modelName = 'QueueLog';

  (QueueLog as any).associate = (models: any) => {
    // No associations defined for QueueLog in the schema
  };
  
  return QueueLog;
};