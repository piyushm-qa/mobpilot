import express, { Router } from "express";
import validationMiddleware from "../middlewares/validations";
import { createRateLimiter } from "@/middlewares/rateLimit";
import { download, downloads, updateCheck } from "@/controllers/releaseController";
import { ReleaseUuidSchema, UpdateCheckQuerySchema } from "@/helpers/validationSchemas/releaseValidation";

/**
 * Public routes the desktop app calls, mounted at /api/app. No sign-in, so an app whose sign-in
 * is broken can still fetch the fix; the signed manifest protects the file instead.
 */
const router: Router = express.Router();

router.get("/update", createRateLimiter({ max: 120, windowMs: 15 * 60 * 1000 }), validationMiddleware(UpdateCheckQuerySchema, "query"), updateCheck);
router.get("/downloads", createRateLimiter({ max: 120, windowMs: 15 * 60 * 1000 }), downloads);
router.get(
  "/releases/:uuid/file",
  createRateLimiter({ max: 30, windowMs: 15 * 60 * 1000 }),
  validationMiddleware(ReleaseUuidSchema, "params"),
  download
);

export default router;
