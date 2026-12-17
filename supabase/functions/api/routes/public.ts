import { Hono } from "hono";
import type { AppEnv } from "../lib/context.ts";
import { env } from "../lib/env.ts";
import { reply } from "../lib/http.ts";
import { sameSecret } from "../lib/crypto.ts";
import { rateLimit } from "../lib/rateLimit.ts";
import { ReleaseUuidSchema, UpdateCheckQuerySchema } from "../lib/schemas.ts";
import { valid } from "../middleware/request.ts";
import { memberAuthAllowTemporary } from "../middleware/auth.ts";
import { getSelf } from "../services/auth.ts";
import { checkForUpdate, findDownloadable, latestDownloads } from "../services/releases.ts";
import { runDailyCleanup } from "../services/maintenance.ts";

const FIFTEEN_MIN = 15 * 60 * 1000;

// ------------------------------------------------------------------ /api/user

/** The signed-in MobPilot account. Answers while the password is still a temporary one (the app reads must_change_password here). */
export const userRoutes = new Hono<AppEnv>();

userRoutes.get("/self", memberAuthAllowTemporary, async (c) => reply(c, await getSelf(c.get("user")!.id), "", "success", 200));

// ------------------------------------------------------------------ /api/app

/**
 * Public routes the desktop app calls. No sign-in, so an app whose sign-in is broken can still
 * fetch the fix; the signed manifest protects the file instead.
 */
export const appRoutes = new Hono<AppEnv>();

/** Always 200, so an old app never treats a server answer as an error. */
appRoutes.get("/update", rateLimit({ max: 120, windowMs: FIFTEEN_MIN }), valid("query", UpdateCheckQuerySchema), async (c) => {
  const query = c.get("valid").query as Record<string, string | undefined>;
  const data = await checkForUpdate({
    platform: c.req.header("x-client-platform") ?? query.platform,
    arch: c.req.header("x-client-arch") ?? query.arch,
    version: c.req.header("x-client-version") ?? query.version,
  });
  return reply(c, data, "", "success", 200);
});

/** The latest installer per platform, for the public download page. */
appRoutes.get("/downloads", rateLimit({ max: 120, windowMs: FIFTEEN_MIN }), async (c) =>
  reply(c, { downloads: await latestDownloads() }, "", "success", 200));

/** The installer: a redirect to its own address in Blob, never cached, so a withdrawn release stops at once. */
appRoutes.get("/releases/:uuid/file", rateLimit({ max: 30, windowMs: FIFTEEN_MIN }), valid("params", ReleaseUuidSchema), async (c) => {
  const release = await findDownloadable(c.get("valid").params.uuid);
  c.header("Cache-Control", "no-store");
  return c.redirect(`${release.blob_url}?download=1`, 302);
});

// ------------------------------------------------------------------ /api/internal

/**
 * Jobs a scheduler calls. Supabase Cron sends "Authorization: Bearer <CRON_SECRET>"; without
 * CRON_SECRET set the route answers 404.
 */
export const internalRoutes = new Hono<AppEnv>();

internalRoutes.get("/cleanup", async (c) => {
  if (!env.CRON_SECRET) return reply(c, null, "Not found", "error", 404, "NOT_FOUND");
  const header = c.req.header("authorization") ?? "";
  if (!sameSecret(header, `Bearer ${env.CRON_SECRET}`)) return reply(c, null, "Not signed in", "error", 401, "UNAUTHENTICATED");
  const result = await runDailyCleanup();
  return reply(c, result, result.failed.length ? "Clean-up finished with errors" : "Clean-up finished", "success", 200);
});
