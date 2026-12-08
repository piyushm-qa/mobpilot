import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createPool } from './db/pool.js';
import { RedirectMailer, SmtpMailer, type Mailer } from './lib/mailer.js';

const config = loadConfig();
const db = createPool(config.databaseUrl);

let mailer: Mailer;
if (config.smtpUrl) {
  mailer = new SmtpMailer(config.smtpUrl, config.mailFrom);
} else {
  throw new Error('SMTP_URL is not set. For local development run `docker compose up -d` and use smtp://127.0.0.1:1025');
}
if (config.mailRedirectTo) {
  mailer = new RedirectMailer(mailer, config.mailRedirectTo);
  console.warn(`MAIL_REDIRECT_TO is set: every email goes to ${config.mailRedirectTo}, not to its recipient. Clear it to email real users.`);
}

const app = await buildApp({ config, db, mailer });
await app.listen({ host: config.host, port: config.port });

const shutdown = async () => {
  await app.close();
  await db.end();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
