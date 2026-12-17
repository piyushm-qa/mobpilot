import { db } from "../models";
import { pruneRateLimits } from "../middlewares/rateLimitStore";
import { cleanupReleases } from "./releaseService";

/**
 * The daily clean-up. The office server runs it from src/crons/index.ts; the cloud server from a
 * Vercel Cron calling GET /api/internal/cleanup (routes/internal.ts). Each part runs on its own,
 * so one failing part does not stop the others.
 */
export const runDailyCleanup = async () => {
  const result: Record<string, unknown> = {};
  const failed: string[] = [];
  const part = async (name: string, run: () => Promise<unknown>) => {
    try {
      result[name] = await run();
    } catch (error) {
      failed.push(name);
      console.error(`daily clean-up: ${name} failed:`, error);
    }
  };
  await part("releases", cleanupReleases);
  await part("rate_limits_removed", pruneRateLimits);
  await part("sign_in_codes_removed", async () => {
    const [, meta] = (await db.sequelize.query("DELETE FROM sign_in_codes WHERE expires_at < now() - interval '1 day'")) as [unknown, any];
    return Number(meta?.rowCount ?? 0);
  });
  return { ...result, failed };
};
