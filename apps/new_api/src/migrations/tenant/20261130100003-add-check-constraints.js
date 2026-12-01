'use strict';

/** CHECK constraints of the organization schema, batched as raw SQL (mirrors src/helpers/constants.ts). */
const CONSTRAINTS = [
  ['role_permissions', 'role_permissions_scope_check', "scope IN ('all', 'project', 'own', 'shared')"],
  ['roles', 'roles_key_check', "key ~ '^[a-z][a-z0-9_]{1,19}$'"],
  ['audit_logs', 'audit_logs_actor_type_check', "actor_type IN ('user', 'agent', 'system', 'super_admin', 'anonymous')"]
];

module.exports = {
  async up(queryInterface) {
    for (const [table, name, check] of CONSTRAINTS) {
      await queryInterface.sequelize.query(`ALTER TABLE ${table} ADD CONSTRAINT ${name} CHECK (${check})`);
    }
  },

  async down(queryInterface) {
    for (const [table, name] of [...CONSTRAINTS].reverse()) {
      await queryInterface.sequelize.query(`ALTER TABLE ${table} DROP CONSTRAINT IF EXISTS ${name}`);
    }
  }
};
