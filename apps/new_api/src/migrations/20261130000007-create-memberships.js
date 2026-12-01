'use strict';

/**
 * Who belongs to which organization, with which role. Lives in public because "my organizations"
 * spans every organization schema. Exactly one active Owner per organization.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('memberships', {
      id: { allowNull: false, autoIncrement: true, primaryKey: true, type: Sequelize.BIGINT },
      organization_id: {
        type: Sequelize.BIGINT,
        allowNull: false,
        references: { model: 'organizations', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE'
      },
      user_id: {
        type: Sequelize.BIGINT,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE'
      },
      role: { type: Sequelize.STRING(20), allowNull: false },
      status: { type: Sequelize.STRING(20), allowNull: false, defaultValue: 'active' },
      removed_at: { type: Sequelize.DATE, allowNull: true },
      removed_by: {
        type: Sequelize.BIGINT,
        allowNull: true,
        references: { model: 'users', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL'
      },
      created_at: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.literal('now()') },
      updated_at: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.literal('now()') }
    });
    await queryInterface.addIndex('memberships', ['organization_id', 'user_id'], { unique: true, name: 'memberships_org_user_unique' });
    await queryInterface.sequelize.query(
      "CREATE UNIQUE INDEX memberships_one_active_owner ON memberships (organization_id) WHERE role = 'owner' AND status = 'active'"
    );
    await queryInterface.sequelize.query(
      "CREATE INDEX memberships_user_active_idx ON memberships (user_id) WHERE status = 'active'"
    );
  },

  async down(queryInterface) {
    await queryInterface.dropTable('memberships');
  }
};
