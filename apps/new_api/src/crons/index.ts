import cron from "node-cron";
import { runDailyCleanup } from "../services/maintenanceService";

/**
 * Scheduled jobs of the API process (loaded by src/server.ts only, never by tests).
 * - 03:15 every day: release files beyond the newest 3 per platform, unfinished uploads,
 *   week-old drafts, ended rate-limit windows and old sign-in codes are removed
 *   (services/maintenanceService.ts). The cloud server runs the same from a Vercel Cron.
 */
const runCrons = () => {
  try {
    cron.schedule("15 3 * * *", async () => {
      try {
        console.log(`daily clean-up: ${JSON.stringify(await runDailyCleanup())}`);
      } catch (error) {
        console.error("daily clean-up failed:", error);
      }
    });
    console.log("✅ All cron jobs initialized successfully");
  } catch (error) {
    console.log("Something went wrong with crons ", error);
  }
};

runCrons();
