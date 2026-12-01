import { Request } from "express";
import { rateLimit, ipKeyGenerator } from "express-rate-limit";
import generalResponse from "../helpers/generalResponse";

interface LimiterOptions {
  /** Requests allowed per window. */
  max: number;
  windowMs: number;
  /** Key requests by the signed-in user instead of the client IP. */
  perUser?: boolean;
}

/**
 * Rate limiter with the standard envelope: 429 RATE_LIMITED plus Retry-After
 * (.claude/docs/api-limits-and-errors.md:143).
 *
 * Counters are kept in memory, which is correct for the single API process configured in
 * ecosystem.config.js. Running several instances needs a shared store first.
 * The client IP comes from `trust proxy` (TRUSTED_PROXIES or TRUST_PROXY_HOPS), never from X-Forwarded-For directly,
 * and IPv6 addresses are grouped by /56 subnet so one host cannot rotate through addresses.
 */
export const createRateLimiter = ({ max, windowMs, perUser = false }: LimiterOptions) =>
  rateLimit({
    windowMs,
    limit: max,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    keyGenerator: (req: Request) => {
      const userId = (req.user as any)?.id;
      if (perUser && userId) return `user:${userId}`;
      return `ip:${ipKeyGenerator(req.ip ?? "unknown")}`;
    },
    handler: (req, res, _next, options) => {
      const resetTime = (req as any).rateLimit?.resetTime as Date | undefined;
      const retryAfterSec = resetTime
        ? Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000))
        : Math.ceil(options.windowMs / 1000);
      res.setHeader("Retry-After", String(retryAfterSec));
      return generalResponse(
        res,
        { retry_after: retryAfterSec },
        `Too many requests. Try again in ${retryAfterSec} seconds.`,
        "error",
        429,
        "RATE_LIMITED"
      );
    },
  });

/**
 * Public auth routes (sign-up, sign-in, refresh, reset): 20 requests per IP per 15 minutes.
 * AUTH_RATE_LIMIT_MAX overrides the count (the test suite raises it; never in production).
 */
export const authLimiter = () =>
  createRateLimiter({ max: Number(process.env.AUTH_RATE_LIMIT_MAX || 20), windowMs: 15 * 60 * 1000 });
