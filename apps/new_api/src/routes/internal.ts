import express, { Request, Response, Router } from "express";
import { createHash, timingSafeEqual } from "crypto";
import envs from "../utils/envConfig";
import generalResponse from "../helpers/generalResponse";
import { runDailyCleanup } from "../services/maintenanceService";

/**
 * Jobs a scheduler calls, mounted at /api/internal. Vercel Cron sends
 * "Authorization: Bearer <CRON_SECRET>"; without CRON_SECRET set the routes answer 404.
 */
const router: Router = express.Router();

const digest = (value: string) => createHash("sha256").update(value).digest();

const fromScheduler = (req: Request) => {
  const header = req.headers.authorization;
  return typeof header === "string" && timingSafeEqual(digest(header), digest(`Bearer ${envs.CRON_SECRET}`));
};

router.get("/cleanup", async (req: Request, res: Response) => {
  if (!envs.CRON_SECRET) return generalResponse(res, null, "Not found", "error", 404, "NOT_FOUND");
  if (!fromScheduler(req)) return generalResponse(res, null, "Not signed in", "error", 401, "UNAUTHENTICATED");
  const result = await runDailyCleanup();
  return generalResponse(res, result, result.failed.length ? "Clean-up finished with errors" : "Clean-up finished", "success", 200);
});

export default router;
