'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('queue_logs', {
      id: {
        allowNull: false,
        autoIncrement: true,
        primaryKey: true,
        type: Sequelize.BIGINT
      },
      queue_id: {
        type: Sequelize.STRING,
        allowNull: true
      },
      process_name: {
        type: Sequelize.STRING,
        allowNull: false
      },
      status: {
        type: Sequelize.ENUM('INPROCESS', 'SUCCESS', 'FAILED'),
        defaultValue: 'INPROCESS'
      },
      data: {
        type: Sequelize.TEXT,
        allowNull: true
      },
      error: {
        type: Sequelize.TEXT,
        allowNull: true
      },
      started_at: {
        allowNull: false,
        type: Sequelize.DATE,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP')
      },
      ended_at: {
        allowNull: true,
        type: Sequelize.DATE
      }
    });
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.dropTable('queue_logs');
  }
};