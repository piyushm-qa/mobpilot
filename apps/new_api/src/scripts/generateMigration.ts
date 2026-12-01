/**
 * Creates an empty, timestamped migration in the right folder:
 *
 *   npm run migration:generate -- --name=create-projects          -> src/migrations/tenant/ (every organization schema)
 *   npm run migration:generate:public -- --name=add-x-to-users    -> src/migrations/ (public schema)
 *
 * A migration in the wrong folder never runs where it is needed (.claude/docs/variants.md:263).
 */
import fs from "fs";
import path from "path";

const kind = process.argv[2];
const nameArg = process.argv.slice(3).find((a) => a.startsWith("--name="));
const name = nameArg?.slice("--name=".length) ?? "";

if (kind !== "tenant" && kind !== "public") {
  console.error("Usage: generateMigration.ts <tenant|public> --name=<kebab-case-description>");
  process.exit(2);
}
if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name)) {
  console.error('Pass --name=<kebab-case-description>, e.g. --name=create-projects');
  process.exit(2);
}

const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
const dir = path.join(__dirname, "..", "migrations", ...(kind === "tenant" ? ["tenant"] : []));
const file = path.join(dir, `${stamp}-${name}.js`);
if (fs.existsSync(file)) {
  console.error(`${file} already exists`);
  process.exit(1);
}

const tenantTemplate = `'use strict';

/**
 * Tenant migration: runs once in EVERY organization schema (org_<id>).
 * - It runs inside a transaction with search_path set to that schema only: create tables unqualified.
 * - Reference public tables explicitly: references: { model: { tableName: 'users', schema: 'public' }, key: 'id' }
 * - No ENUM (the runner refuses it): use Sequelize.STRING(n) and a CHECK constraint in raw SQL.
 * - Name every index. Never edit this file after it has run anywhere; add a new migration instead.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    // await queryInterface.createTable('example_items', {
    //   id: { allowNull: false, autoIncrement: true, primaryKey: true, type: Sequelize.BIGINT },
    //   uuid: { allowNull: false, unique: true, type: Sequelize.UUID, defaultValue: Sequelize.literal('gen_random_uuid()') },
    //   created_by: { type: Sequelize.BIGINT, allowNull: true, references: { model: { tableName: 'users', schema: 'public' }, key: 'id' }, onUpdate: 'CASCADE', onDelete: 'SET NULL' },
    //   created_at: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.literal('now()') },
    //   updated_at: { allowNull: false, type: Sequelize.DATE, defaultValue: Sequelize.literal('now()') }
    // });
  },

  async down(queryInterface, Sequelize) {
    // await queryInterface.dropTable('example_items');
  }
};
`;

const publicTemplate = `'use strict';

/**
 * Public-schema migration (global tables: users, sessions, the organization registry...).
 * Organization data belongs in a tenant migration instead (npm run migration:generate).
 * Runs inside a transaction. Never edit this file after it has run anywhere; add a new migration instead.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
  },

  async down(queryInterface, Sequelize) {
  }
};
`;

fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(file, kind === "tenant" ? tenantTemplate : publicTemplate);
console.log(`Created ${path.relative(process.cwd(), file)}`);
