import { Hono } from "hono";
import { cors } from "hono/cors";
import type { AppEnv } from "./lib/context.ts";
import { configProblems, env } from "./lib/env.ts";
import { fail, reply } from "./lib/http.ts";
import { clientIp } from "./lib/ip.ts";
import { sameSecret } from "./lib/crypto.ts";
import { parseBody } from "./middleware/request.ts";
import { authRoutes } from "./routes/auth.ts";
import { adminRoutes } from "./routes/admin.ts";
import { appRoutes, internalRoutes, userRoutes } from "./routes/public.ts";

/**
 * MobPilot's API as one Supabase Edge Function. It keeps the paths (/api/...), the
 * { meta, data } answers and the error codes the apps already use. The website forwards /api/*
 * here (deploy/vercel/deploy.mjs), so browsers stay on the website's own address.
 */
export const createApp = () => {
  const app = new Hono<AppEnv>().basePath("/api");

  // Request id and security headers. API answers are personal and must never be cached.
  app.use("*", async (c, next) => {
    const requestId = crypto.randomUUID();
    c.set("requestId", requestId);
    c.set("ip", clientIp((name) => c.req.header(name)));
    c.set("user", undefined);
    await next();
    c.header("X-Request-Id", requestId);
    if (!c.res.headers.has("Cache-Control")) c.header("Cache-Control", "no-store");
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
    c.header("X-Frame-Options", "DENY");
  });

  // CORS: an explicit allow-list with credentials. Other origins get no CORS headers at all.
  app.use(
    "*",
    cors({
      origin: (origin) => (origin && env.ALLOWED_ORIGINS.includes(origin) ? origin : null),
      credentials: true,
      allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
      allowHeaders: ["Content-Type", "Authorization", "Idempotency-Key"],
      exposeHeaders: ["X-Request-Id", "Retry-After", "Location"],
      maxAge: 600,
    }),
  );

  // Missing or unsafe settings: every route answers 503 until they are fixed. Only names are logged.
  let reported = false;
  app.use("*", async (c, next) => {
    const problems = configProblems();
    if (!problems.length) return next();
    if (!reported) {
      reported = true;
      console.error(`API settings need attention: ${problems.join("; ")}`);
    }
    c.header("Retry-After", "60");
    return reply(c, null, "The service is not set up yet. Try again later.", "error", 503, "SERVICE_UNAVAILABLE");
  });

  app.use("*", parseBody);

  // Every client reaches the API through the website, whose Vercel route adds the shared secret and
  // the visitor's address. A call straight to the function's own address gets the plain 404, so
  // nobody can bypass the per-address limits with a made-up address. The health check and the
  // scheduler's clean-up (which has its own secret) stay reachable.
  app.use("*", async (c, next) => {
    if (!env.PROXY_SECRET) return next();
    if (c.req.path === "/api/health" || c.req.path === "/api/internal/cleanup") return next();
    const presented = c.req.header("x-mobpilot-proxy");
    if (presented && sameSecret(presented, env.PROXY_SECRET)) return next();
    return reply(c, null, "Not found", "error", 404, "NOT_FOUND");
  });

  app.get("/health", (c) =>
    reply(c, { status: "OK", timestamp: new Date().toISOString(), environment: env.ENVIRONMENT }, "API is healthy", "success", 200));
  app.route("/auth", authRoutes);
  app.route("/user", userRoutes);
  app.route("/app", appRoutes);
  app.route("/internal", internalRoutes);
  app.route("/admin", adminRoutes);

  app.notFound((c) => reply(c, null, "Not found", "error", 404, "NOT_FOUND"));
  app.onError((error, c) => fail(c, error));
  return app;
};
