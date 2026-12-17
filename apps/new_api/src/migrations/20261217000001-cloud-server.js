'use strict';

/**
 * The cloud server on Vercel (docs/CLOUD_SERVER.md): no long-running process, the admin panel on the
 * internet, open sign-up with the admin's approval.
 *
 * - rate_limits: request counters shared by every function instance (middlewares/rateLimitStore.ts).
 *   The key is a SHA-256, so no address or email is stored.
 * - sign_in_codes: the 6-digit code emailed after the admin's password. Only hashes are kept; a code
 *   allows 5 tries and lives 10 minutes.
 * - users.desktop_access_at: when the admin first turned on desktop access. A person who signed up
 *   themselves and never had it is "waiting for approval".
 * - app_releases.blob_url: where the installer is in Vercel Blob (RELEASE_STORAGE=blob).
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    const t = await queryInterface.sequelize.transaction();
    try {
      await queryInterface.createTable('rate_limits', {
        key: { type: Sequelize.STRING(64), primaryKey: true, allowNull: false },
        hits: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
        reset_at: { type: Sequelize.DATE, allowNull: false }
      }, { transaction: t });
      await queryInterface.sequelize.query('CREATE INDEX rate_limits_reset_at ON rate_limits (reset_at)', { transaction: t });

      await queryInterface.createTable('sign_in_codes', {
        id: { type: Sequelize.BIGINT, autoIncrement: true, primaryKey: true, allowNull: false },
        user_id: { type: Sequelize.BIGINT, allowNull: false, references: { model: 'users', key: 'id' }, onDelete: 'CASCADE' },
        client: { type: Sequelize.STRING(16), allowNull: false },
        challenge_hash: { type: Sequelize.STRING(64), allowNull: false },
        code_hash: { type: Sequelize.STRING(64), allowNull: false },
        attempts: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
        sends: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 1 },
        last_sent_at: { type: Sequelize.DATE, allowNull: false },
        expires_at: { type: Sequelize.DATE, allowNull: false },
        used_at: { type: Sequelize.DATE, allowNull: true },
        ip: { type: Sequelize.STRING(64), allowNull: true },
        created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') }
      }, { transaction: t });
      for (const sql of [
        'CREATE UNIQUE INDEX sign_in_codes_challenge_unique ON sign_in_codes (challenge_hash)',
        'CREATE INDEX sign_in_codes_user ON sign_in_codes (user_id, created_at)',
        "ALTER TABLE sign_in_codes ADD CONSTRAINT sign_in_codes_client_check CHECK (client IN ('admin_web'))",
        'ALTER TABLE sign_in_codes ADD CONSTRAINT sign_in_codes_attempts_check CHECK (attempts >= 0 AND sends >= 1)'
      ]) {
        await queryInterface.sequelize.query(sql, { transaction: t });
      }

      await queryInterface.addColumn('users', 'desktop_access_at', { type: Sequelize.DATE, allowNull: true }, { transaction: t });
      // Everyone who has or had access through an admin counts as approved already.
      await queryInterface.sequelize.query(
        'UPDATE users SET desktop_access_at = COALESCE(invited_at, updated_at, created_at) WHERE desktop_access = true OR invited_by IS NOT NULL',
        { transaction: t }
      );

      await queryInterface.addColumn('app_releases', 'blob_url', { type: Sequelize.STRING(500), allowNull: true }, { transaction: t });
      await queryInterface.sequelize.query(
        "ALTER TABLE app_releases ADD CONSTRAINT app_releases_blob_url_check CHECK (blob_url IS NULL OR blob_url ~ '^https://[a-z0-9]+[.]public[.]blob[.]vercel-storage[.]com/releases/')",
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
      await queryInterface.sequelize.query('ALTER TABLE app_releases DROP CONSTRAINT IF EXISTS app_releases_blob_url_check', { transaction: t });
      await queryInterface.removeColumn('app_releases', 'blob_url', { transaction: t });
      await queryInterface.removeColumn('users', 'desktop_access_at', { transaction: t });
      await queryInterface.dropTable('sign_in_codes', { transaction: t });
      await queryInterface.dropTable('rate_limits', { transaction: t });
      await t.commit();
    } catch (error) {
      await t.rollback();
      throw error;
    }
  }
};
