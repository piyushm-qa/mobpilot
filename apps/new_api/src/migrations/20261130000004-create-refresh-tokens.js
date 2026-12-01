'use strict';

/**
 * One row per refresh token, grouped by session (the token family). A token is claimed once
 * (used_at); presenting a used token again revokes the whole session. Only the SHA-256 is stored.
 * expires_at slides 30 days from each rotation.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('refresh_tokens', {
      id: { allowNull: false, autoIncrement: true, primaryKey: true, type: Sequelize.BIGINT },
      session_id: {
        type: Sequelize.BIGINT,
        allowNull: false,
        references: { model: 'user_sessions', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE'
      },
      parent_id: {
        type: Sequelize.BIGINT,
        allowNull: true,
        references: { model: 'refresh_tokens', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL'
      },
      token_hash: { type: Sequelize.STRING(64), allowNull: false },
      expires_at: { allowNull: false, type: Sequelize.DATE },
      used_at: { allowNull: true, type: Sequelize.DATE },
      revoked_at: { allowNull: true, type: Sequelize.DATE },
      created_at: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.literal('now()') }
    });
    await queryInterface.addIndex('refresh_tokens', ['token_hash'], { unique: true, name: 'refresh_tokens_token_hash_unique' });
    await queryInterface.addIndex('refresh_tokens', ['session_id'], { name: 'refresh_tokens_session_idx' });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('refresh_tokens');
  }
};
