'use strict';

/**
 * Account columns ported from apps/cloud-api (C001/C002):
 * - uuid: the id APIs expose (the numeric id never leaves the server)
 * - email_normalized: lower-cased address, unique among accounts that are not deleted, so a
 *   deleted account's address can sign up again. Replaces the global unique on `email`.
 * - time_zone, email_verified_at, terms_version / terms_accepted_at
 * - trial_used_at (one free trial per user), signup_notice_at ("account exists" mail cooldown)
 * - password_changed_at
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('users', 'uuid', {
      type: Sequelize.UUID,
      allowNull: false,
      defaultValue: Sequelize.literal('gen_random_uuid()')
    });
    await queryInterface.addColumn('users', 'email_normalized', { type: Sequelize.STRING(254), allowNull: true });
    await queryInterface.sequelize.query('UPDATE users SET email_normalized = lower(trim(email))');
    await queryInterface.sequelize.query('ALTER TABLE users ALTER COLUMN email_normalized SET NOT NULL');
    await queryInterface.addColumn('users', 'time_zone', { type: Sequelize.STRING(64), allowNull: false, defaultValue: 'UTC' });
    await queryInterface.addColumn('users', 'email_verified_at', { type: Sequelize.DATE, allowNull: true });
    await queryInterface.sequelize.query(
      'UPDATE users SET email_verified_at = COALESCE(updated_at, created_at, now()) WHERE is_verified = true'
    );
    await queryInterface.addColumn('users', 'terms_version', { type: Sequelize.STRING(32), allowNull: true });
    await queryInterface.addColumn('users', 'terms_accepted_at', { type: Sequelize.DATE, allowNull: true });
    await queryInterface.addColumn('users', 'trial_used_at', { type: Sequelize.DATE, allowNull: true });
    await queryInterface.addColumn('users', 'signup_notice_at', { type: Sequelize.DATE, allowNull: true });
    await queryInterface.addColumn('users', 'password_changed_at', { type: Sequelize.DATE, allowNull: true });

    await queryInterface.addIndex('users', ['uuid'], { unique: true, name: 'users_uuid_unique' });
    await queryInterface.sequelize.query('ALTER TABLE users DROP CONSTRAINT IF EXISTS users_email_key');
    await queryInterface.sequelize.query('DROP INDEX IF EXISTS users_email_unique');
    await queryInterface.sequelize.query(
      'CREATE UNIQUE INDEX users_email_normalized_active_unique ON users (email_normalized) WHERE deleted_at IS NULL'
    );
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query('DROP INDEX IF EXISTS users_email_normalized_active_unique');
    await queryInterface.removeIndex('users', 'users_uuid_unique');
    for (const column of [
      'password_changed_at', 'signup_notice_at', 'trial_used_at', 'terms_accepted_at',
      'terms_version', 'email_verified_at', 'time_zone', 'email_normalized', 'uuid'
    ]) {
      await queryInterface.removeColumn('users', column);
    }
    await queryInterface.addIndex('users', ['email'], { unique: true, name: 'users_email_unique' });
  }
};
