'use strict';

/**
 * Platform audit trail (sign-ups, sign-ins, sessions, organization lifecycle). Each organization
 * has its own trail in its schema. Append-only: the app role can read and insert, never update
 * or delete (enforced by grants). Rows are hash-chained per chain_key so tampering is detectable.
 * No foreign keys: actor and target ids are snapshots that must outlive the rows they name.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('audit_logs', {
      id: { allowNull: false, autoIncrement: true, primaryKey: true, type: Sequelize.BIGINT },
      uuid: { allowNull: false, type: Sequelize.UUID, defaultValue: Sequelize.literal('gen_random_uuid()') },
      chain_key: { type: Sequelize.STRING(40), allowNull: false },
      actor_type: { type: Sequelize.STRING(20), allowNull: false },
      actor_user_uuid: { type: Sequelize.UUID, allowNull: true },
      action: { type: Sequelize.STRING(80), allowNull: false },
      target_type: { type: Sequelize.STRING(40), allowNull: true },
      target_uuid: { type: Sequelize.STRING(64), allowNull: true },
      organization_uuid: { type: Sequelize.UUID, allowNull: true },
      ip: { type: Sequelize.STRING(64), allowNull: true },
      details: { type: Sequelize.JSONB, allowNull: false, defaultValue: {} },
      created_at: { allowNull: false, type: Sequelize.DATE },
      prev_hash: { type: Sequelize.STRING(64), allowNull: true },
      hash: { type: Sequelize.STRING(64), allowNull: false }
    });
    await queryInterface.addIndex('audit_logs', ['uuid'], { unique: true, name: 'audit_logs_uuid_unique' });
    await queryInterface.addIndex('audit_logs', ['chain_key', 'id'], { name: 'audit_logs_chain_idx' });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('audit_logs');
  }
};
