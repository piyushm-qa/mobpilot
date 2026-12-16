'use strict';

/**
 * Accounts that the admin adds for the MobPilot desktop app (office setup, docs/OFFICE_SERVER.md).
 *
 * users:
 * - desktop_access: the person may sign in to the desktop app. Off for self-registered accounts;
 *   on for the admins that exist when this runs.
 * - temp_password_expires_at: set while the password is a temporary one from an invite or a
 *   "send new password"; the person must choose their own before anything else works, and the
 *   temporary one stops working at this time. NULL once they have chosen their own.
 * - invite_status / invited_at / invited_by: whether the last invite mail went out.
 * - phone, team, job_title: basic details the admin keeps.
 *
 * user_sessions:
 * - client_platform / client_version / client_build: what the desktop app reported at sign-in,
 *   so the admin sees who runs which version.
 * - client 'admin_web': the admin panel's own session kind (cookie mp_admin_rt).
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    const t = await queryInterface.sequelize.transaction();
    try {
      await queryInterface.addColumn('users', 'desktop_access', {
        type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false
      }, { transaction: t });
      await queryInterface.addColumn('users', 'temp_password_expires_at', { type: Sequelize.DATE, allowNull: true }, { transaction: t });
      await queryInterface.addColumn('users', 'invite_status', { type: Sequelize.STRING(10), allowNull: true }, { transaction: t });
      await queryInterface.addColumn('users', 'invited_at', { type: Sequelize.DATE, allowNull: true }, { transaction: t });
      await queryInterface.addColumn('users', 'invited_by', {
        type: Sequelize.BIGINT, allowNull: true, references: { model: 'users', key: 'id' }, onDelete: 'SET NULL'
      }, { transaction: t });
      await queryInterface.addColumn('users', 'phone', { type: Sequelize.STRING(32), allowNull: true }, { transaction: t });
      await queryInterface.addColumn('users', 'team', { type: Sequelize.STRING(80), allowNull: true }, { transaction: t });
      await queryInterface.addColumn('users', 'job_title', { type: Sequelize.STRING(80), allowNull: true }, { transaction: t });
      await queryInterface.sequelize.query(
        "ALTER TABLE users ADD CONSTRAINT users_invite_status_check CHECK (invite_status IN ('queued', 'sent', 'failed'))",
        { transaction: t }
      );
      await queryInterface.sequelize.query(
        `UPDATE users SET desktop_access = true
           WHERE id IN (SELECT ur.user_id FROM user_roles ur JOIN roles r ON r.id = ur.role_id
                         WHERE r.key IN ('super_admin', 'admin'))`,
        { transaction: t }
      );

      await queryInterface.addColumn('user_sessions', 'client_platform', { type: Sequelize.STRING(16), allowNull: true }, { transaction: t });
      await queryInterface.addColumn('user_sessions', 'client_version', { type: Sequelize.STRING(32), allowNull: true }, { transaction: t });
      await queryInterface.addColumn('user_sessions', 'client_build', { type: Sequelize.STRING(32), allowNull: true }, { transaction: t });
      await queryInterface.sequelize.query(
        'ALTER TABLE user_sessions DROP CONSTRAINT IF EXISTS user_sessions_client_check', { transaction: t }
      );
      await queryInterface.sequelize.query(
        "ALTER TABLE user_sessions ADD CONSTRAINT user_sessions_client_check CHECK (client IN ('web', 'desktop', 'web_bff', 'admin_web'))",
        { transaction: t }
      );
      await t.commit();
    } catch (error) {
      await t.rollback();
      throw error;
    }
  },

  async down(queryInterface) {
    const t = await queryInterface.sequelize.transaction();
    try {
      await queryInterface.sequelize.query("DELETE FROM user_sessions WHERE client = 'admin_web'", { transaction: t });
      await queryInterface.sequelize.query(
        'ALTER TABLE user_sessions DROP CONSTRAINT IF EXISTS user_sessions_client_check', { transaction: t }
      );
      await queryInterface.sequelize.query(
        "ALTER TABLE user_sessions ADD CONSTRAINT user_sessions_client_check CHECK (client IN ('web', 'desktop', 'web_bff'))",
        { transaction: t }
      );
      for (const column of ['client_build', 'client_version', 'client_platform']) {
        await queryInterface.removeColumn('user_sessions', column, { transaction: t });
      }
      await queryInterface.sequelize.query('ALTER TABLE users DROP CONSTRAINT IF EXISTS users_invite_status_check', { transaction: t });
      for (const column of [
        'job_title', 'team', 'phone', 'invited_by', 'invited_at', 'invite_status', 'temp_password_expires_at', 'desktop_access'
      ]) {
        await queryInterface.removeColumn('users', column, { transaction: t });
      }
      await t.commit();
    } catch (error) {
      await t.rollback();
      throw error;
    }
  }
};
