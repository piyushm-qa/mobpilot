'use strict';

/**
 * CHECK constraints for the account and organization tables, batched in one raw-SQL migration
 * (.claude/docs/database-conventions.md:332-351). The allowed values are mirrored by the
 * `as const` arrays in the models and by the Joi schemas.
 */
const CONSTRAINTS = [
  ['email_tokens', 'email_tokens_purpose_check', "purpose IN ('verify_email', 'password_reset')"],
  ['user_sessions', 'user_sessions_client_check', "client IN ('web', 'desktop')"],
  ['login_throttles', 'login_throttles_failed_count_check', 'failed_count >= 0'],
  ['organizations', 'organizations_name_check', 'char_length(name) BETWEEN 2 AND 80'],
  ['organizations', 'organizations_slug_check', "slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'"],
  ['organizations', 'organizations_status_check', "status IN ('trial', 'active', 'past_due', 'read_only', 'suspended', 'deleted')"],
  ['organizations', 'organizations_provisioning_status_check', "provisioning_status IN ('pending', 'running', 'ready', 'failed')"],
  ['organizations', 'organizations_provisioning_attempts_check', 'provisioning_attempts >= 0'],
  ['memberships', 'memberships_role_check', "role IN ('owner', 'admin', 'qa_lead', 'qa_tester', 'viewer')"],
  ['memberships', 'memberships_status_check', "status IN ('active', 'removed')"],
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
