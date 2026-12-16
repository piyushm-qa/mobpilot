import express, { Application, NextFunction, Request, Response } from "express";
import cors from "cors";
import path from "path";
import { randomUUID } from "crypto";
import morgan from "morgan";
import basicAuth from "express-basic-auth";
import swaggerUi from "swagger-ui-express";
import { engine } from "express-handlebars";
import envs, { allowedOrigins, isOpenEnv, trustedProxies } from "./utils/envConfig";
import generalResponse, { classifyError } from "./helpers/generalResponse";
import { RequestUserType } from "./types/users";
import swaggerSpec, { swaggerUiOptions } from "./utils/swagger";
import { routes } from "./routes/index";
import { BULL_BOARD_PATH, bullBoardHandlers } from "./utils/bullBoard";
import { mountAdminPanel } from "./utils/adminPanel";

declare module "express" {
  interface Request {
    user: RequestUserType | undefined;
    files: Array<Express.Multer.File>;
    requestId?: string;
  }
}

/**
 * Builds the Express app. No side effects: it does not connect to the database or Redis and
 * does not listen, so tests can import it. src/server.ts starts the process.
 */
export const createApp = (): Application => {
  const app = express();
  app.disable("x-powered-by");
  app.set("etag", false);
  // Trust proxies by address when TRUSTED_PROXIES is set (the website's Next.js server, an
  // ingress), otherwise exactly the configured number of hops; never `true` (.claude/docs/security.md:207).
  app.set("trust proxy", trustedProxies.length > 0 ? trustedProxies : envs.TRUST_PROXY_HOPS > 0 ? envs.TRUST_PROXY_HOPS : false);

  // Request id and security headers. API responses are personal and must never be cached.
  app.use((req: Request, res: Response, next: NextFunction) => {
    const requestId = randomUUID();
    req.requestId = requestId;
    res.setHeader("X-Request-Id", requestId);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Frame-Options", "DENY");
    next();
  });

  // CORS: an explicit allow-list with credentials. Other origins get no CORS headers at all.
  app.use(
    cors({
      origin: (origin, callback) => callback(null, origin && allowedOrigins.includes(origin) ? origin : false),
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
      allowedHeaders: ["Content-Type", "Authorization", "Idempotency-Key"],
      exposedHeaders: ["X-Request-Id", "Retry-After", "Location"],
      maxAge: 600,
    })
  );

  if (envs.NODE_ENV !== "test") app.use(morgan("dev"));
  app.use(express.static(path.join(__dirname, "./../public")));

  // Skip JSON parsing for webhook routes to preserve the raw body.
  const jsonParser = express.json({ limit: "1mb" });
  app.use((req, res, next) => (req.path.includes("/webhook/stripe") ? next() : jsonParser(req, res, next)));
  app.use(express.urlencoded({ extended: true, limit: "1mb" }));

  app.engine("hbs", engine({ extname: ".hbs", defaultLayout: false }));
  app.set("view engine", "hbs");
  app.set("views", path.join(__dirname, "helpers", "templates"));

  // API docs: open in development and test; elsewhere only behind basic auth, and not mounted
  // at all when no credentials are configured.
  const docsAuth = envs.DOCS_USER && envs.DOCS_PASSWORD
    ? basicAuth({ users: { [envs.DOCS_USER]: envs.DOCS_PASSWORD }, challenge: true })
    : null;
  if (isOpenEnv || docsAuth) {
    const guard = isOpenEnv ? [] : [docsAuth!];
    app.use("/api-docs", ...guard, swaggerUi.serve, swaggerUi.setup(swaggerSpec, swaggerUiOptions));
    app.get("/api-docs.json", ...guard, (_req, res) => {
      res.setHeader("Content-Type", "application/json");
      res.send(swaggerSpec);
    });
  }

  app.use("/api", routes);

  // Queue dashboard: outside /api, before the 404 handler, only when its credentials are set.
  const bullBoard = bullBoardHandlers();
  if (bullBoard) app.use(BULL_BOARD_PATH, ...bullBoard);

  // Admin panel and its public pages (apps/admin build), when built.
  mountAdminPanel(app);

  app.use((_req, res) => generalResponse(res, null, "Not found", "error", 404, "NOT_FOUND"));

  // The one app-level error handler. Controllers answer through fail(); this catches what never
  // reaches one: unreadable bodies, oversized bodies, a database outage, and anything unexpected.
  app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
    const mapped = classifyError(err);
    if (mapped.status >= 500) console.error(`[${req.requestId}] unhandled error:`, err?.stack || err);
    if (mapped.retryAfterSec !== undefined) res.setHeader("Retry-After", String(mapped.retryAfterSec));
    return generalResponse(res, mapped.data, mapped.message, "error", mapped.status, mapped.code);
  });

  return app;
};

export default createApp;
