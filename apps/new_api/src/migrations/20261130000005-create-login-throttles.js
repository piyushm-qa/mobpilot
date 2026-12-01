'use strict';

/**
 * Failed sign-ins per account AND client IP, so a stranger on another network cannot lock the
 * real user out; an account-wide ceiling still stops guessing spread over many IPs.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('login_throttles', {
      id: { allowNull: false, autoIncrement: true, primaryKey: true, type: Sequelize.BIGINT },
      user_id: {
        type: Sequelize.BIGINT,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE'
      },
      ip: { type: Sequelize.STRING(64), allowNull: false },
      failed_count: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      first_failed_at: { type: Sequelize.DATE, allowNull: true },
      locked_until: { type: Sequelize.DATE, allowNull: true }
    });
    await queryInterface.addIndex('login_throttles', ['user_id', 'ip'], { unique: true, name: 'login_throttles_user_ip_unique' });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('login_throttles');
  }
};
