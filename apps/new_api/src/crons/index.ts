import cron from "node-cron";
import { cleanupReleases } from "../services/releaseService";

/**
 * Scheduled jobs of the API process (loaded by src/server.ts only, never by tests).
 * - 03:15 every day: release files beyond the newest 3 per platform, unfinished uploads and
 *   week-old drafts are removed (services/releaseService.ts cleanupReleases).
 */
const runCrons = () => {
  try {
    cron.schedule("15 3 * * *", async () => {
      try {
        const result = await cleanupReleases();
        if (result.files_removed || result.parts_removed || result.drafts_removed) {
          console.log(`release cleanup: ${JSON.stringify(result)}`);
        }
      } catch (error) {
        console.error("release cleanup failed:", error);
      }
    });
    console.log("✅ All cron jobs initialized successfully");
  } catch (error) {
    console.log("Something went wrong with crons ", error);
  }
};

runCrons();
