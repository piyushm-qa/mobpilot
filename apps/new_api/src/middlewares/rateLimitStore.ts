import { QueryTypes } from "sequelize";
import type { ClientRateLimitInfo, Options, Store } from "express-rate-limit";
import { db } from "../models";
import { sha256 } from "../helpers/crypto";

/**
 * express-rate-limit counters in Postgres (table rate_limits), so every API instance counts the same
 * requests: on Vercel each function instance has its own memory, and a counter kept there would let
 * a client spread its attempts over instances. Fixed windows like the memory store; one upsert per
 * request. Keys are hashed (they hold IP addresses and hashed emails).
 */
export class PostgresRateLimitStore implements Store {
  windowMs = 60_000;
  /** Counters are not in this process, so the limiter must not assume it saw every hit. */
  localKeys = false;
  readonly prefix: string;

  constructor(prefix: string) {
    this.prefix = prefix;
  }

  init(options: Options): void {
    this.windowMs = options.windowMs;
  }

  private id(key: string) {
    return sha256(`${this.prefix}|${key}`);
  }

  async get(key: string): Promise<ClientRateLimitInfo | undefined> {
    const rows = (await db.sequelize.query("SELECT hits, reset_at FROM rate_limits WHERE key = :key AND reset_at > now()", {
      replacements: { key: this.id(key) },
      type: QueryTypes.SELECT,
    })) as Array<{ hits: number; reset_at: Date }>;
    return rows[0] ? { totalHits: Number(rows[0].hits), resetTime: new Date(rows[0].reset_at) } : undefined;
  }

  async increment(key: string): Promise<ClientRateLimitInfo> {
    // A window that has ended starts over at 1; otherwise the hit is added to it.
    const rows = (await db.sequelize.query(
      `INSERT INTO rate_limits (key, hits, reset_at) VALUES (:key, 1, now() + make_interval(secs => :secs))
       ON CONFLICT (key) DO UPDATE SET
         hits = CASE WHEN rate_limits.reset_at <= now() THEN 1 ELSE rate_limits.hits + 1 END,
         reset_at = CASE WHEN rate_limits.reset_at <= now() THEN EXCLUDED.reset_at ELSE rate_limits.reset_at END
       RETURNING hits, reset_at`,
      { replacements: { key: this.id(key), secs: this.windowMs / 1000 }, type: QueryTypes.SELECT }
    )) as Array<{ hits: number; reset_at: Date }>;
    return { totalHits: Number(rows[0].hits), resetTime: new Date(rows[0].reset_at) };
  }

  async decrement(key: string): Promise<void> {
    await db.sequelize.query("UPDATE rate_limits SET hits = GREATEST(hits - 1, 0) WHERE key = :key AND reset_at > now()", {
      replacements: { key: this.id(key) },
    });
  }

  async resetKey(key: string): Promise<void> {
    await db.sequelize.query("DELETE FROM rate_limits WHERE key = :key", { replacements: { key: this.id(key) } });
  }
}

/** Deletes counters whose window ended more than a day ago (the daily clean-up). Returns how many. */
export const pruneRateLimits = async (): Promise<number> => {
  const [, meta] = (await db.sequelize.query("DELETE FROM rate_limits WHERE reset_at < now() - interval '1 day'")) as [unknown, any];
  return Number(meta?.rowCount ?? 0);
};
