'use strict';

/**
 * The organization registry. Each organization's own data lives in its schema, named by the
 * generated column schema_name (org_<id>): it can never be written or point anywhere else.
 * provisioning_* track the background job that creates and migrates that schema.
 * status (trial, active, read_only...) is the only field that controls access (docs/SaaS/03 §3).
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('organizations', {
      id: { allowNull: false, autoIncrement: true, primaryKey: true, type: Sequelize.BIGINT },
      uuid: { allowNull: false, type: Sequelize.UUID, defaultValue: Sequelize.literal('gen_random_uuid()') },
      name: { type: Sequelize.STRING(80), allowNull: false },
      slug: { type: Sequelize.STRING(60), allowNull: false },
      time_zone: { type: Sequelize.STRING(64), allowNull: false, defaultValue: 'UTC' },
      status: { type: Sequelize.STRING(20), allowNull: false },
      status_reason: { type: Sequelize.STRING(40), allowNull: true },
      status_changed_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('now()') },
      trial_ends_at: { type: Sequelize.DATE, allowNull: true },
      created_by: {
        type: Sequelize.BIGINT,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT'
      },
      provisioning_status: { type: Sequelize.STRING(20), allowNull: false, defaultValue: 'pending' },
      provisioning_attempts: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      provisioning_error: { type: Sequelize.STRING(500), allowNull: true },
      provisioning_started_at: { type: Sequelize.DATE, allowNull: true },
      provisioned_at: { type: Sequelize.DATE, allowNull: true },
      creation_idempotency_key: { type: Sequelize.STRING(100), allowNull: true },
      created_at: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.literal('now()') },
      updated_at: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.literal('now()') }
    });
    await queryInterface.sequelize.query(
      "ALTER TABLE organizations ADD COLUMN schema_name VARCHAR(30) GENERATED ALWAYS AS ('org_' || id::text) STORED"
    );
    await queryInterface.addIndex('organizations', ['uuid'], { unique: true, name: 'organizations_uuid_unique' });
    await queryInterface.addIndex('organizations', ['slug'], { unique: true, name: 'organizations_slug_unique' });
    await queryInterface.addIndex('organizations', ['schema_name'], { unique: true, name: 'organizations_schema_name_unique' });
    await queryInterface.addIndex('organizations', ['created_by', 'created_at'], { name: 'organizations_created_by_idx' });
    await queryInterface.sequelize.query(
      'CREATE UNIQUE INDEX organizations_creator_idempotency_unique ON organizations (created_by, creation_idempotency_key) WHERE creation_idempotency_key IS NOT NULL'
    );
    // The provisioning backstop scans organizations that are not ready yet.
    await queryInterface.sequelize.query(
      "CREATE INDEX organizations_provisioning_open_idx ON organizations (provisioning_status, updated_at) WHERE provisioning_status <> 'ready'"
    );
  },

  async down(queryInterface) {
    await queryInterface.dropTable('organizations');
  }
};
