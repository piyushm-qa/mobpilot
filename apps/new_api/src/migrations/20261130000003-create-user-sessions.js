'use strict';

/**
 * One row per sign-in (device). The access token's `sid` claim is this row's uuid, and every
 * request checks it, so sign-out and password changes take effect at once.
 * absolute_expires_at caps a session at 90 days however often it is refreshed.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('user_sessions', {
      id: { allowNull: false, autoIncrement: true, primaryKey: true, type: Sequelize.BIGINT },
      uuid: { allowNull: false, type: Sequelize.UUID, defaultValue: Sequelize.literal('gen_random_uuid()') },
      user_id: {
        type: Sequelize.BIGINT,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE'
      },
      client: { type: Sequelize.STRING(10), allowNull: false },
      device_name: { type: Sequelize.STRING(100), allowNull: true },
      ip: { type: Sequelize.STRING(64), allowNull: true },
      user_agent: { type: Sequelize.STRING(300), allowNull: true },
      created_at: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.literal('now()') },
      last_seen_at: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.literal('now()') },
      absolute_expires_at: { allowNull: false, type: Sequelize.DATE },
      revoked_at: { allowNull: true, type: Sequelize.DATE },
      revoked_reason: { allowNull: true, type: Sequelize.STRING(40) }
    });
    await queryInterface.addIndex('user_sessions', ['uuid'], { unique: true, name: 'user_sessions_uuid_unique' });
    await queryInterface.sequelize.query(
      'CREATE INDEX user_sessions_user_active_idx ON user_sessions (user_id) WHERE revoked_at IS NULL'
    );
  },

  async down(queryInterface) {
    await queryInterface.dropTable('user_sessions');
  }
};
