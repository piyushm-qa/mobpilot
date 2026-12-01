'use strict';

/** Single-use email links (verify email, password reset). Only the SHA-256 of a token is stored. */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('email_tokens', {
      id: { allowNull: false, autoIncrement: true, primaryKey: true, type: Sequelize.BIGINT },
      user_id: {
        type: Sequelize.BIGINT,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE'
      },
      purpose: { type: Sequelize.STRING(20), allowNull: false },
      token_hash: { type: Sequelize.STRING(64), allowNull: false },
      expires_at: { type: Sequelize.DATE, allowNull: false },
      used_at: { type: Sequelize.DATE, allowNull: true },
      created_at: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.literal('now()') }
    });
    await queryInterface.addIndex('email_tokens', ['token_hash'], { unique: true, name: 'email_tokens_token_hash_unique' });
    await queryInterface.addIndex('email_tokens', ['user_id', 'purpose', 'created_at'], {
      name: 'email_tokens_user_purpose_created_idx'
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('email_tokens');
  }
};
