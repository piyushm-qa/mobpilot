import "server-only";
import { z } from "zod";

/**
 * The website's server configuration, validated once (deployment-and-config.md:68-70).
 * Every other module reads `serverEnv()`, never `process.env`. Nothing here reaches the browser:
 * the site has no NEXT_PUBLIC_ variables.
 */
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

const Schema = z
  .object({
    BACKEND_URL: z.url({ protocol: /^https?$/ }).transform((value) => value.replace(/\/+$/, "")),
    BACKEND_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60_000).default(8000),
    APP_ORIGIN: z.url({ protocol: /^https?$/ }).transform((value) => new URL(value).origin),
    COOKIE_SECURE: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
    WEBSITE_TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
  })
  .superRefine((value, ctx) => {
    // A site served anywhere but this machine must use HTTPS-only cookies and sit behind a proxy
    // that appends the visitor's address: with no proxy, a visitor could write X-Forwarded-For.
    const local = LOCAL_HOSTS.has(new URL(value.APP_ORIGIN).hostname);
    if (!local && !value.COOKIE_SECURE) {
      ctx.addIssue({ code: "custom", path: ["COOKIE_SECURE"], message: "must be true when APP_ORIGIN is not localhost" });
    }
    if (!local && value.WEBSITE_TRUST_PROXY_HOPS === 0) {
      ctx.addIssue({ code: "custom", path: ["WEBSITE_TRUST_PROXY_HOPS"], message: "must be at least 1 when APP_ORIGIN is not localhost" });
    }
  });

export type ServerEnv = z.infer<typeof Schema>;

let cached: ServerEnv | undefined;

export function serverEnv(): ServerEnv {
  if (cached) return cached;
  const parsed = Schema.safeParse(process.env);
  if (!parsed.success) {
    // Names and rules only: values can be secrets.
    const problems = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ");
    throw new Error(`Invalid website configuration (${problems}). See .env.example.`);
  }
  cached = parsed.data;
  return cached;
}
