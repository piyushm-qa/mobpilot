import type { MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";
import type { AppContext, AppEnv } from "./context.ts";
import { sql } from "./db.ts";
import { sha256 } from "./crypto.ts";
import { env } from "./env.ts";
import { ipKeyGenerator } from "./ip.ts";
import { reply } from "./http.ts";
import { ADMIN_REFRESH_COOKIE, REFRESH_COOKIE } from "./constants.ts";

interface LimiterOptions {
  /** Requests allowed per window. */
  max: number;
  windowMs: number;
  /** Key requests by the signed-in person instead of the client address. */
  perUser?: boolean;
  /** Custom key (the email signed in with); falls back to the client address when it returns nothing. */
  key?: (c: AppContext) => string | undefined;
  /** Count only answers of 400 and above (failed sign-ins). */
  failuresOnly?: boolean;
}

export const ipKey = (ip: string) => `ip:${ipKeyGenerator(ip || "unknown")}`;

/**
 * A fixed-window rate limiter whose counters are in Postgres (table rate_limits), so every function
 * instance counts the same requests. Each route counts on its own. The stored key is a SHA-256: no
 * address or email is kept. Over the limit: 429 RATE_LIMITED with Retry-After, in the envelope.
 */
export const rateLimit = ({ max, windowMs, perUser = false, key, failuresOnly = false }: LimiterOptions): MiddlewareHandler<AppEnv> => {
  const prefix = `${max}/${windowMs}/${failuresOnly ? "f" : ""}${perUser ? "u" : ""}${key ? "k" : ""}`;
  return async (c, next) => {
    const route = `${c.req.method} ${c.req.routePath}`;
    const user = c.get("user");
    const raw = perUser && user ? `${route}|user:${user.id}` : `${route}|${key?.(c) ?? ipKey(c.get("ip"))}`;
    const id = sha256(`${prefix}|${raw}`);
    // A window that has ended starts over at 1; otherwise the hit is added to it.
    const [row] = await sql`
      insert into rate_limits (key, hits, reset_at) values (${id}, 1, now() + make_interval(secs => ${windowMs / 1000}))
      on conflict (key) do update set
        hits = case when rate_limits.reset_at <= now() then 1 else rate_limits.hits + 1 end,
        reset_at = case when rate_limits.reset_at <= now() then excluded.reset_at else rate_limits.reset_at end
      returning hits, reset_at, extract(epoch from (reset_at - now())) as left_sec`;
    const hits = Number(row.hits);
    const resetSec = Math.max(1, Math.ceil(Number(row.left_sec)));
    c.header("RateLimit-Policy", `${max};w=${Math.round(windowMs / 1000)}`);
    c.header("RateLimit", `limit=${max}, remaining=${Math.max(0, max - hits)}, reset=${resetSec}`);
    if (hits > max) {
      c.header("Retry-After", String(resetSec));
      return reply(c, { retry_after: resetSec }, `Too many requests. Try again in ${resetSec} seconds.`, "error", 429, "RATE_LIMITED");
    }
    await next();
    if (failuresOnly && c.res.status < 400) {
      await sql`update rate_limits set hits = greatest(hits - 1, 0) where key = ${id} and reset_at > now()`;
    }
  };
};

const FIFTEEN_MIN = 15 * 60 * 1000;
const authMax = (fallback: number) => env.AUTH_RATE_LIMIT_MAX || fallback;

/** Public auth routes (sign-up, sign-in, reset): 20 requests per address per 15 minutes. */
export const authLimiter = () => rateLimit({ max: authMax(20), windowMs: FIFTEEN_MIN });

/** Sign-in: failed attempts per email address (10 per 15 minutes, from any computer). */
export const signinEmailLimiter = () =>
  rateLimit({
    max: authMax(10),
    windowMs: FIFTEEN_MIN,
    failuresOnly: true,
    key: (c) => {
      const email = c.get("body")?.email;
      const value = typeof email === "string" ? email.trim().toLowerCase() : "";
      return value ? `signin:${sha256(value)}` : undefined;
    },
  });

/** Refresh: per refresh token (30 per 15 minutes), plus a generous ceiling per address. */
export const refreshTokenLimiter = () =>
  rateLimit({
    max: authMax(30),
    windowMs: FIFTEEN_MIN,
    key: (c) => {
      const body = c.get("body");
      const token =
        (typeof body?.refresh_token === "string" && body.refresh_token) ||
        getCookie(c, ADMIN_REFRESH_COOKIE) ||
        getCookie(c, REFRESH_COOKIE);
      return token ? `refresh:${sha256(String(token))}` : undefined;
    },
  });

export const refreshIpLimiter = () => rateLimit({ max: authMax(120), windowMs: FIFTEEN_MIN });

/** A signed-in person changing their password: 10 per 15 minutes per account. */
export const changePasswordLimiter = () => rateLimit({ max: authMax(10), windowMs: FIFTEEN_MIN, perUser: true });

/** Deletes counters whose window ended more than a day ago (the daily clean-up). */
export const pruneRateLimits = async (): Promise<number> => {
  const result = await sql`delete from rate_limits where reset_at < now() - interval '1 day'`;
  return Number(result.count ?? 0);
};
