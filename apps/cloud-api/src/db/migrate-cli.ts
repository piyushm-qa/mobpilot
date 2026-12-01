import { migrate } from './migrate.js';

const url = process.env.MIGRATION_DATABASE_URL;
if (!url) {
  console.error('MIGRATION_DATABASE_URL is not set (see .env.example)');
  process.exit(1);
}
const applied = await migrate(url, (m) => console.log(m));
console.log(applied.length ? `${applied.length} migration(s) applied` : 'Database is up to date');
