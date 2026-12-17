import { createApp } from "./app";
import { assertPermitKey } from "./services/permitService";

/**
 * The cloud server's entry: one Vercel Function serves /api (docs/CLOUD_SERVER.md). It only builds
 * the app. There is no listen, no socket.io, no crons (a Vercel Cron calls /api/internal/cleanup)
 * and no queue worker (QUEUE_MODE=direct sends mail after the response). Sequelize connects on
 * first use; connectDB() is not called, since it retries forever.
 */
assertPermitKey();

// The app connects as its own role (APP_DATABASE_URL, which envConfig copied to DATABASE_URL). The
// owner addresses the Neon integration also puts in the environment are dropped from this process.
if (process.env.APP_DATABASE_URL) {
  for (const name of Object.keys(process.env)) {
    if (/^(DATABASE_URL_UNPOOLED|POSTGRES_|PG(HOST|USER|PASSWORD|DATABASE)|NEON_)/.test(name)) delete process.env[name];
  }
  delete process.env.APP_DATABASE_URL;
}

const app = createApp();

export default app;
