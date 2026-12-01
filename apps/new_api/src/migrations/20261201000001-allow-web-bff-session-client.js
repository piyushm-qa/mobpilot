'use strict';

/**
 * Adds the `web_bff` session client: the website's Next.js server holds the refresh token for
 * the browser and presents it in the request body (apps/new-website). The allowed values mirror
 * SESSION_CLIENTS in src/helpers/constants.ts.
 */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(`
      ALTER TABLE user_sessions DROP CONSTRAINT IF EXISTS user_sessions_client_check;
      ALTER TABLE user_sessions ADD CONSTRAINT user_sessions_client_check CHECK (client IN ('web', 'desktop', 'web_bff'));
    `);
  },

  async down(queryInterface) {
    // Fails if a web_bff session exists: end those sessions first rather than deleting them here.
    await queryInterface.sequelize.query(`
      ALTER TABLE user_sessions DROP CONSTRAINT IF EXISTS user_sessions_client_check;
      ALTER TABLE user_sessions ADD CONSTRAINT user_sessions_client_check CHECK (client IN ('web', 'desktop'));
    `);
  }
};
