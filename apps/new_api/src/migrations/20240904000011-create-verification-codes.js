'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('verification_codes', {
      id: {
        allowNull: false,
        autoIncrement: true,
        primaryKey: true,
        type: Sequelize.BIGINT
      },
      user_id: {
        type: Sequelize.BIGINT,
        allowNull: false,
        references: {
          model: 'users',
          key: 'id'
        },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE'
      },
      code: {
        type: Sequelize.STRING,
        allowNull: false
      },
      type: {
        type: Sequelize.STRING,
        allowNull: false,
        comment: 'email, password_reset, admin_password_reset, reset_token, admin_reset_token'
      },
      is_used: {
        type: Sequelize.BOOLEAN,
        defaultValue: false
      },
      expires_at: {
        type: Sequelize.DATE,
        allowNull: true
      },
      created_at: {
        allowNull: false,
        type: Sequelize.DATE,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP')
      },
      updated_at: {
        allowNull: true,
        type: Sequelize.DATE
      }
    });

    // Add indexes
    await queryInterface.addIndex('verification_codes', ['user_id'], {
      name: 'verification_codes_user_id_index'
    });

    await queryInterface.addIndex('verification_codes', ['code'], {
      name: 'verification_codes_code_index'
    });

    await queryInterface.addIndex('verification_codes', ['type'], {
      name: 'verification_codes_type_index'
    });
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.dropTable('verification_codes');
  }
};