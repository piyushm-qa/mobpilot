import { Request } from "express";
import { rateLimit, ipKeyGenerator } from "express-rate-limit";
import generalResponse from "../helpers/generalResponse";
import { sha256 } from "../helpers/crypto";
import { ADMIN_REFRESH_COOKIE, REFRESH_COOKIE } from "../utils/authConfig";
import envs from "../utils/envConfig";
import { PostgresRateLimitStore } from "./rateLimitStore";

interface LimiterOptions {
  /** Requests allowed per window. */
  max: number;
  windowMs: number;
  /** Key requests by the signed-in user instead of the client IP. */
  perUser?: boolean;
  /** Custom key (for example the email signed in with); falls back to the client IP when it returns nothing. */
  key?: (req: Request) => string | undefined;
  /** Count only answers of 400 and above (failed sign-ins). */
  failuresOnly?: boolean;
}

/**
 * The client IP key. express-rate-limit 8.7 maps "::ffff:a.b.c.d" back to the IPv4 address, so
 * every office PC counts on its own (8.0 put them all in one IPv6 /56 group).
 */
export const ipKey = (req: Request) => `ip:${ipKeyGenerator(req.ip ?? "unknown")}`;

/**
 * Rate limiter with the standard envelope: 429 RATE_LIMITED plus Retry-After
 * (.claude/docs/api-limits-and-errors.md:143).
 *
 * Counters are kept in memory for the single API process of the office server
 * (RATE_LIMIT_STORE=memory), or in Postgres where several instances answer (the cloud,
 * RATE_LIMIT_STORE=postgres, middlewares/rateLimitStore.ts). Each route counts on its own, as each
 * limiter has always had its own counters.
 * The client IP comes from `trust proxy` (TRUSTED_PROXIES or TRUST_PROXY_HOPS), never from X-Forwarded-For directly,
 * and IPv6 addresses are grouped by /56 subnet so one host cannot rotate through addresses.
 */
export const createRateLimiter = ({ max, windowMs, perUser = false, key, failuresOnly = false }: LimiterOptions) =>
  rateLimit({
    windowMs,
    limit: max,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    skipSuccessfulRequests: failuresOnly,
    ...(envs.RATE_LIMIT_STORE === "postgres"
      ? { store: new PostgresRateLimitStore(`${max}/${windowMs}/${failuresOnly ? "f" : ""}${perUser ? "u" : ""}${key ? "k" : ""}`) }
      : {}),
    keyGenerator: (req: Request) => {
      const route = `${req.method} ${req.baseUrl}${(req.route as any)?.path ?? ""}`;
      const userId = (req.user as any)?.id;
      if (perUser && userId) return `${route}|user:${userId}`;
      const custom = key?.(req);
      return `${route}|${custom ?? ipKey(req)}`;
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

const authMax = (fallback: number) => Number(process.env.AUTH_RATE_LIMIT_MAX || fallback);
const FIFTEEN_MIN = 15 * 60 * 1000;

/**
 * Sign-in: failed attempts per email address (10 per 15 minutes, from any computer), on top of
 * the per-IP limit and the account lockout. Successful sign-ins do not count.
 */
export const signinEmailLimiter = () =>
  createRateLimiter({
    max: authMax(10),
    windowMs: FIFTEEN_MIN,
    failuresOnly: true,
    key: (req) => {
      const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
      return email ? `signin:${sha256(email)}` : undefined;
    },
  });

/**
 * Refresh: per refresh token (30 per 15 minutes, which a well-behaved app never reaches), plus a
 * generous ceiling per IP, so one office PC with several people still refreshes freely.
 */
export const refreshTokenLimiter = () =>
  createRateLimiter({
    max: authMax(30),
    windowMs: FIFTEEN_MIN,
    key: (req) => {
      const token =
        (typeof req.body?.refresh_token === "string" && req.body.refresh_token) ||
        req.cookies?.[ADMIN_REFRESH_COOKIE] ||
        req.cookies?.[REFRESH_COOKIE];
      return token ? `refresh:${sha256(String(token))}` : undefined;
    },
  });

export const refreshIpLimiter = () => createRateLimiter({ max: authMax(120), windowMs: FIFTEEN_MIN });

/** Signed-in person changing their password: 10 per 15 minutes per account. */
export const changePasswordLimiter = () => createRateLimiter({ max: authMax(10), windowMs: FIFTEEN_MIN, perUser: true });
