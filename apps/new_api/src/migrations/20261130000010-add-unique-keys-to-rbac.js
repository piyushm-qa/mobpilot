'use strict';

/**
 * Natural keys of the platform RBAC tables. Seeders match rows on these keys, so they must be
 * unique in the database, not only in code. Module and permission keys are system-defined
 * (global unique); role keys are admin-editable and can be re-created after a soft delete.
 */
module.exports = {
  async up(queryInterface) {
    await queryInterface.addIndex('modules', ['key'], { unique: true, name: 'modules_key_unique' });
    await queryInterface.addIndex('permissions', ['key'], { unique: true, name: 'permissions_key_unique' });
    await queryInterface.sequelize.query('CREATE UNIQUE INDEX roles_key_active_unique ON roles (key) WHERE deleted_at IS NULL');
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query('DROP INDEX IF EXISTS roles_key_active_unique');
    await queryInterface.removeIndex('permissions', 'permissions_key_unique');
    await queryInterface.removeIndex('modules', 'modules_key_unique');
  }
};
