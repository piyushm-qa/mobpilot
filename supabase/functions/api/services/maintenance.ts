import { sql } from "../lib/db.ts";
import { pruneRateLimits } from "../lib/rateLimit.ts";
import { cleanupReleases } from "./releases.ts";

/**
 * The daily clean-up, called by Supabase Cron (pg_cron and pg_net, see the daily_cleanup
 * migration) through GET /api/internal/cleanup. Each part runs on its own, so one failing part
 * does not stop the others.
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
  const removed = async (query: Promise<{ count: number }>) => Number((await query).count ?? 0);
  await part("releases", cleanupReleases);
  await part("rate_limits_removed", pruneRateLimits);
  await part("sign_in_codes_removed", () => removed(sql`delete from sign_in_codes where expires_at < now() - interval '1 day'`));
  // Refresh tokens and email links that ended more than a day ago can never be used again.
  await part("refresh_tokens_removed", () => removed(sql`delete from refresh_tokens where expires_at < now() - interval '1 day'`));
  await part("email_tokens_removed", () => removed(sql`delete from email_tokens where expires_at < now() - interval '1 day'`));
  // Work cut off when a worker stopped at a limit: the log says so, and the admin panel shows the
  // invite as not sent, with its button to send it again.
  await part("stopped_jobs_marked", () =>
    removed(sql`
      update queue_logs set status = 'FAILED', ended_at = now(), error = 'The worker stopped before the job finished.'
       where status = 'INPROCESS' and started_at < now() - interval '1 hour'`));
  await part("stuck_invites_marked", () =>
    removed(sql`update users set invite_status = 'failed' where invite_status = 'queued' and invited_at < now() - interval '1 hour'`));
  return { ...result, failed };
};
