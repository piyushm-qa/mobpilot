'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    // Add foreign key constraint for profile_picture field
    await queryInterface.addConstraint('users', {
      fields: ['profile_picture'],
      type: 'foreign key',
      name: 'users_profile_picture_fkey',
      references: {
        table: 'files',
        field: 'id'
      },
      onUpdate: 'CASCADE',
      onDelete: 'SET NULL'
    });
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.removeConstraint('users', 'users_profile_picture_fkey');
  }
};