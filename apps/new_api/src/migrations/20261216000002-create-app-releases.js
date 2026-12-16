'use strict';

/**
 * Desktop app releases (.claude/docs/force-update.md, office setup in docs/OFFICE_SERVER.md).
 *
 * One row per installer: the signed manifest and its Ed25519 signature are kept exactly as
 * uploaded, so the app can check them itself. A version is never reused per platform and arch
 * (partial unique on rows that are not deleted; only drafts are ever deleted), and there is at
 * most one latest release per platform and arch.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    const t = await queryInterface.sequelize.transaction();
    try {
      await queryInterface.createTable('app_releases', {
        id: { type: Sequelize.BIGINT, autoIncrement: true, primaryKey: true, allowNull: false },
        uuid: { type: Sequelize.UUID, allowNull: false, defaultValue: Sequelize.literal('gen_random_uuid()') },
        platform: { type: Sequelize.STRING(10), allowNull: false },
        arch: { type: Sequelize.STRING(10), allowNull: false },
        kind: { type: Sequelize.STRING(10), allowNull: false },
        version: { type: Sequelize.STRING(40), allowNull: false },
        update_type: { type: Sequelize.STRING(10), allowNull: false, defaultValue: 'optional' },
        status: { type: Sequelize.STRING(10), allowNull: false, defaultValue: 'draft' },
        is_latest: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
        notes: { type: Sequelize.TEXT, allowNull: true },
        file_name: { type: Sequelize.STRING(200), allowNull: false },
        size_bytes: { type: Sequelize.BIGINT, allowNull: false },
        sha512: { type: Sequelize.STRING(128), allowNull: false },
        manifest: { type: Sequelize.TEXT, allowNull: false },
        signature: { type: Sequelize.STRING(200), allowNull: false },
        key_id: { type: Sequelize.STRING(32), allowNull: false },
        uploaded_at: { type: Sequelize.DATE, allowNull: true },
        file_removed_at: { type: Sequelize.DATE, allowNull: true },
        published_at: { type: Sequelize.DATE, allowNull: true },
        withdrawn_at: { type: Sequelize.DATE, allowNull: true },
        created_by: { type: Sequelize.BIGINT, allowNull: true, references: { model: 'users', key: 'id' }, onDelete: 'SET NULL' },
        published_by: { type: Sequelize.BIGINT, allowNull: true, references: { model: 'users', key: 'id' }, onDelete: 'SET NULL' },
        withdrawn_by: { type: Sequelize.BIGINT, allowNull: true, references: { model: 'users', key: 'id' }, onDelete: 'SET NULL' },
        created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
        updated_at: { type: Sequelize.DATE, allowNull: true },
        deleted_at: { type: Sequelize.DATE, allowNull: true }
      }, { transaction: t });

      const sql = [
        'CREATE UNIQUE INDEX app_releases_uuid_unique ON app_releases (uuid)',
        'CREATE UNIQUE INDEX app_releases_version_unique ON app_releases (platform, arch, version) WHERE deleted_at IS NULL',
        'CREATE UNIQUE INDEX app_releases_one_latest ON app_releases (platform, arch) WHERE is_latest AND deleted_at IS NULL',
        'CREATE INDEX app_releases_platform_status ON app_releases (platform, arch, status) WHERE deleted_at IS NULL',
        "ALTER TABLE app_releases ADD CONSTRAINT app_releases_platform_check CHECK (platform IN ('win32', 'linux'))",
        "ALTER TABLE app_releases ADD CONSTRAINT app_releases_arch_check CHECK (arch IN ('x64', 'arm64'))",
        "ALTER TABLE app_releases ADD CONSTRAINT app_releases_kind_check CHECK (kind IN ('nsis', 'deb'))",
        "ALTER TABLE app_releases ADD CONSTRAINT app_releases_update_type_check CHECK (update_type IN ('optional', 'required'))",
        "ALTER TABLE app_releases ADD CONSTRAINT app_releases_status_check CHECK (status IN ('draft', 'published', 'withdrawn'))",
        "ALTER TABLE app_releases ADD CONSTRAINT app_releases_version_check CHECK (version ~ '^[0-9]{1,9}([.][0-9]{1,9}){0,3}$')",
        "ALTER TABLE app_releases ADD CONSTRAINT app_releases_sha512_check CHECK (sha512 ~ '^[0-9a-f]{128}$')",
        'ALTER TABLE app_releases ADD CONSTRAINT app_releases_size_check CHECK (size_bytes > 0)',
        "ALTER TABLE app_releases ADD CONSTRAINT app_releases_latest_published_check CHECK (NOT is_latest OR status = 'published')"
      ];
      for (const statement of sql) await queryInterface.sequelize.query(statement, { transaction: t });
      await t.commit();
    } catch (error) {
      await t.rollback();
      throw error;
    }
  },

  async down(queryInterface) {
    await queryInterface.dropTable('app_releases');
  }
};
