'use strict';

/**
 * Organization roles and permissions (two-tier RBAC: platform staff roles live in public).
 * Seeded from docs/SaaS/03 §4-5 when the schema is created. role_permissions.scope says where
 * a permission applies: everywhere, only on projects the member belongs to, only their own
 * items, or only items shared with them.
 * created_by / updated_by point at public.users: tenant tables reference public explicitly.
 */
const publicUser = (Sequelize) => ({
  type: Sequelize.BIGINT,
  allowNull: true,
  references: { model: { tableName: 'users', schema: 'public' }, key: 'id' },
  onUpdate: 'CASCADE',
  onDelete: 'SET NULL'
});

const timestamps = (Sequelize) => ({
  created_at: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.literal('now()') },
  updated_at: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.literal('now()') }
});

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('modules', {
      id: { allowNull: false, autoIncrement: true, primaryKey: true, type: Sequelize.BIGINT },
      key: { type: Sequelize.STRING(50), allowNull: false },
      name: { type: Sequelize.STRING(100), allowNull: false },
      description: { type: Sequelize.STRING(255), allowNull: true },
      module_order: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      is_active: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      ...timestamps(Sequelize)
    });
    await queryInterface.addIndex('modules', ['key'], { unique: true, name: 'modules_key_unique' });

    await queryInterface.createTable('permissions', {
      id: { allowNull: false, autoIncrement: true, primaryKey: true, type: Sequelize.BIGINT },
      module_id: {
        type: Sequelize.BIGINT,
        allowNull: false,
        references: { model: 'modules', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE'
      },
      key: { type: Sequelize.STRING(80), allowNull: false },
      name: { type: Sequelize.STRING(100), allowNull: false },
      description: { type: Sequelize.STRING(255), allowNull: true },
      is_active: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      ...timestamps(Sequelize)
    });
    await queryInterface.addIndex('permissions', ['key'], { unique: true, name: 'permissions_key_unique' });

    await queryInterface.createTable('roles', {
      id: { allowNull: false, autoIncrement: true, primaryKey: true, type: Sequelize.BIGINT },
      key: { type: Sequelize.STRING(20), allowNull: false },
      name: { type: Sequelize.STRING(50), allowNull: false },
      description: { type: Sequelize.STRING(255), allowNull: true },
      is_system: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      is_active: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      created_by: publicUser(Sequelize),
      updated_by: publicUser(Sequelize),
      ...timestamps(Sequelize)
    });
    await queryInterface.addIndex('roles', ['key'], { unique: true, name: 'roles_key_unique' });

    await queryInterface.createTable('role_permissions', {
      id: { allowNull: false, autoIncrement: true, primaryKey: true, type: Sequelize.BIGINT },
      role_id: {
        type: Sequelize.BIGINT,
        allowNull: false,
        references: { model: 'roles', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE'
      },
      permission_id: {
        type: Sequelize.BIGINT,
        allowNull: false,
        references: { model: 'permissions', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE'
      },
      scope: { type: Sequelize.STRING(10), allowNull: false, defaultValue: 'all' },
      created_at: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.literal('now()') }
    });
    await queryInterface.addIndex('role_permissions', ['role_id', 'permission_id'], {
      unique: true,
      name: 'role_permissions_role_permission_unique'
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('role_permissions');
    await queryInterface.dropTable('roles');
    await queryInterface.dropTable('permissions');
    await queryInterface.dropTable('modules');
  }
};
