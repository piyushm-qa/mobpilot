import Joi from "joi";
import { isIP } from "net";

// .env.uat for the uat environment, .env everywhere else. Values already in the process
// environment (PM2, CI, tests) win over the file.
const fileEnv = process.env.NODE_ENV || "development";
require("dotenv").config({ path: fileEnv === "uat" ? ".env.uat" : ".env", quiet: true });

// An unset NODE_ENV means production (fails closed; see .claude/docs/deployment.md:240).
if (!process.env.NODE_ENV) process.env.NODE_ENV = "production";
// On Vercel the Neon integration owns DATABASE_URL (the schema owner); the API connects as the app
// role instead (APP_DATABASE_URL, made by scripts/cloud-setup.js db). Set before anything reads it.
if (process.env.APP_DATABASE_URL) process.env.DATABASE_URL = process.env.APP_DATABASE_URL;
// Every process runs in UTC (.claude/docs/api-limits-and-errors.md:403).
if (!process.env.TZ) process.env.TZ = "UTC";

const IDENT = /^[a-z_][a-z0-9_]{0,62}$/;
const optional = Joi.string().allow("").default("");

const schema = Joi.object({
  NODE_ENV: Joi.string().valid("development", "test", "staging", "uat", "production").required(),
  PORT: Joi.number().integer().min(1).max(65535).default(8787),
  TZ: Joi.string().default("UTC"),
  API_URL: optional,
  PUBLIC_WEB_URL: Joi.string().uri({ scheme: ["http", "https"] }).default("http://localhost:5500"),
  FRONTEND_URL: optional,
  ALLOWED_ORIGINS: optional,
  TRUST_PROXY_HOPS: Joi.number().integer().min(0).max(5).default(0),
  // Comma-separated proxy addresses to trust instead of a hop count: loopback, linklocal,
  // uniquelocal, IPs or CIDRs (for example the website's Next.js server). Wins over TRUST_PROXY_HOPS.
  TRUSTED_PROXIES: optional,
  COOKIE_SECURE: Joi.boolean().truthy("true").falsy("false").default(false),
  JWT_SECRET: Joi.string().min(32).required().messages({
    "string.min": "JWT_SECRET must be at least 32 characters",
  }),
  DATABASE_URL: Joi.string().required(),
  MIGRATION_DATABASE_URL: optional,
  DB_APP_ROLE: Joi.string().pattern(IDENT).default("mobpilot_app"),
  DB_POOL_MAX: Joi.number().integer().min(1).max(100).default(10),
  DATABASE_CA_CERT: optional,
  // off = don't send the session timeouts when connecting (a pooler such as Neon's refuses startup
  // options); the cloud sets them on the app role instead (scripts/cloud-setup.js db).
  DB_SESSION_TIMEOUTS: Joi.string().valid("on", "off").default("on"),
  MAIL_HOST: optional,
  MAIL_PORT: optional,
  MAIL_SECURE: optional,
  MAIL_SECURE_TLS: optional,
  MAIL_USERNAME: optional,
  MAIL_PASSWORD: optional,
  MAIL_FROM: Joi.string().allow("").default("no-reply@mobpilot.local"),
  MAIL_FROM_NAME: Joi.string().allow("").default("MobPilot"),
  // Testing: send every email to this one inbox instead of its real recipient (empty = off).
  MAIL_REDIRECT_TO: Joi.string().trim().email({ tlds: { allow: false } }).allow("").default(""),
  REDIS_URL: Joi.string().uri({ scheme: ["redis", "rediss"] }).default("redis://127.0.0.1:6379"),
  QUEUE_PREFIX: Joi.string().pattern(/^[A-Za-z0-9_-]{1,40}$/).default("mobpilot"),
  QUEUE_MAIL_CONCURRENCY: Joi.number().integer().min(1).max(50).default(10),
  QUEUE_WORKERS: Joi.string().valid("on", "off").default("on"),
  // redis = jobs go to BullMQ and a worker sends them; direct = no Redis: the API sends each job
  // itself right after answering (serverless, where no worker runs). Retry delays in ms.
  QUEUE_MODE: Joi.string().valid("redis", "direct").default("redis"),
  QUEUE_DIRECT_RETRY_MS: Joi.string().pattern(/^\d{1,6}(,\d{1,6}){0,4}$/).default("0,5000,20000"),
  // memory = counters in this process (one API process); postgres = shared by every instance.
  RATE_LIMIT_STORE: Joi.string().valid("memory", "postgres").default("memory"),
  BULL_BOARD_USER: optional,
  BULL_BOARD_PASSWORD: optional,
  DOCS_USER: optional,
  DOCS_PASSWORD: optional,
  SEED_DEMO_PASSWORD: optional,
  // open = anyone may sign up (the SaaS website); invite_only = only the admin adds accounts (office setup).
  SIGNUP_MODE: Joi.string().valid("open", "invite_only").default("open"),
  // The admin panel and admin sign-in answer only requests made on this computer (no HTTPS yet).
  ADMIN_LOOPBACK_ONLY: Joi.boolean().truthy("true").falsy("false").default(true),
  // Admin sign-in asks for a 6-digit code sent by email after the password. Unset = on whenever the
  // admin panel is reachable from other computers (ADMIN_LOOPBACK_ONLY=false).
  ADMIN_SIGNIN_CODE: Joi.string().valid("on", "off", "").default(""),
  // Where the admin panel is, for the "new sign-up" email (unset = PUBLIC_WEB_URL/admin).
  ADMIN_PANEL_URL: Joi.string().uri({ scheme: ["http", "https"] }).allow("").default(""),
  // Ed25519 key (base64 PKCS#8 DER) that signs the desktop app's permit; `npm run keys:permit` makes one.
  PERMIT_PRIVATE_KEY: optional,
  // Where uploaded installers are kept (outside the repository); empty = releases are off.
  RELEASES_DIR: optional,
  // disk = RELEASES_DIR on this computer; blob = Vercel Blob (needs BLOB_READ_WRITE_TOKEN), where the
  // admin panel uploads the file itself and only the newest published file per platform is kept.
  RELEASE_STORAGE: Joi.string().valid("disk", "blob").default("disk"),
  BLOB_READ_WRITE_TOKEN: optional,
  // Vercel Cron sends "Authorization: Bearer <CRON_SECRET>" to the daily clean-up (empty = route off).
  CRON_SECRET: Joi.string().min(16).allow("").default(""),
  // Comma-separated Ed25519 public keys (base64 SPKI DER) that may sign a release manifest.
  RELEASE_PUBLIC_KEYS: optional,
  RELEASE_MAX_MB: Joi.number().integer().min(1).max(2048).default(500),
  // Page where people download MobPilot; shown in the invite mail (empty = "ask your admin").
  DOWNLOAD_URL: Joi.string().uri({ scheme: ["http", "https"] }).allow("").default(""),
  // A list of installers kept elsewhere (the website's downloads.json, files in Vercel Blob), merged into
  // the download page per platform when newer than this server's own release (empty = off).
  DOWNLOAD_LIST_URL: Joi.string().uri({ scheme: ["https"] }).allow("").default(""),
  AWS_S3_CDN_URL: optional,
  AWS_REGION: optional,
  AWS_ACCESS_KEY_ID: optional,
  AWS_SECRET_ACCESS_KEY: optional,
  AWS_S3_BUCKET: optional,
}).unknown(true);

const { value, error } = schema.validate(process.env, { abortEarly: false, convert: true });
if (error) {
  // Names and rules only: values can be secrets.
  const problems = error.details.map((d) => `${d.path.join(".")}: ${d.type}`).join("; ");
  throw new Error(`Invalid configuration (${problems}). See .env.example.`);
}

/** Environments where developer conveniences are allowed. Every gate is an allow-list. */
export const OPEN_ENVIRONMENTS = ["development", "test"] as const;
export const isOpenEnv = (OPEN_ENVIRONMENTS as readonly string[]).includes(value.NODE_ENV);

const PROXY_KEYWORDS = new Set(["loopback", "linklocal", "uniquelocal"]);
const isProxyAddress = (entry: string): boolean => {
  if (PROXY_KEYWORDS.has(entry)) return true;
  const [ip, bits, extra] = entry.split("/");
  const version = isIP(ip);
  if (!version || extra !== undefined) return false;
  return bits === undefined || (/^\d{1,3}$/.test(bits) && Number(bits) <= (version === 4 ? 32 : 128));
};

/**
 * Proxies trusted by address (Express `trust proxy` list). Trusting by address, not by count,
 * keeps a client that reaches the API directly from choosing its own IP, while the website's
 * server can still pass on the visitor's address. Proxy addresses are not secret, so a bad
 * entry is named in the error.
 */
export const trustedProxies: string[] = String(value.TRUSTED_PROXIES)
  .split(",")
  .map((s: string) => s.trim())
  .filter(Boolean);
const badProxy = trustedProxies.find((entry) => !isProxyAddress(entry));
if (badProxy) {
  throw new Error(`Invalid configuration (TRUSTED_PROXIES: "${badProxy}" is not loopback, linklocal, uniquelocal, an IP or a CIDR). See .env.example.`);
}

export const allowedOrigins: string[] = String(value.ALLOWED_ORIGINS)
  .split(",")
  .map((s: string) => s.trim().replace(/\/+$/, ""))
  .filter(Boolean);

if (!isOpenEnv) {
  const problems: string[] = [];
  if (!value.COOKIE_SECURE) problems.push("COOKIE_SECURE must be true");
  if (/change-me/i.test(value.JWT_SECRET)) problems.push("JWT_SECRET is still the example value");
  if (!value.MAIL_HOST) problems.push("MAIL_HOST is required");
  if (allowedOrigins.length === 0) problems.push("ALLOWED_ORIGINS is required");
  if (value.SIGNUP_MODE === "invite_only" && !value.PERMIT_PRIVATE_KEY) {
    problems.push("PERMIT_PRIVATE_KEY is required for desktop sign-in (npm run keys:permit)");
  }
  if (value.BULL_BOARD_PASSWORD && String(value.BULL_BOARD_PASSWORD).length < 16) {
    problems.push("BULL_BOARD_PASSWORD must be at least 16 characters");
  }
  // An admin panel on the internet needs the emailed code as well as the password.
  if (!value.ADMIN_LOOPBACK_ONLY && value.ADMIN_SIGNIN_CODE === "off") {
    problems.push("ADMIN_SIGNIN_CODE can't be off while ADMIN_LOOPBACK_ONLY is false");
  }
  if (value.RELEASE_STORAGE === "blob" && !value.BLOB_READ_WRITE_TOKEN) {
    problems.push("BLOB_READ_WRITE_TOKEN is required when RELEASE_STORAGE=blob");
  }
  if (problems.length) throw new Error(`Invalid ${value.NODE_ENV} configuration: ${problems.join("; ")}`);
  if (value.MAIL_REDIRECT_TO) {
    console.warn(`MAIL_REDIRECT_TO is set: every email goes to ${value.MAIL_REDIRECT_TO}, not to its recipient. Clear it to email real users.`);
  }
}

const envs = {
  NODE_ENV: value.NODE_ENV as string,
  PORT: value.PORT as number,
  API_URL: value.API_URL as string,
  PUBLIC_WEB_URL: String(value.PUBLIC_WEB_URL).replace(/\/+$/, ""),
  FRONTEND_URL: value.FRONTEND_URL as string,
  TRUST_PROXY_HOPS: value.TRUST_PROXY_HOPS as number,
  COOKIE_SECURE: value.COOKIE_SECURE as boolean,
  DATABASE_URL: value.DATABASE_URL as string,
  MIGRATION_DATABASE_URL: value.MIGRATION_DATABASE_URL as string,
  DB_APP_ROLE: value.DB_APP_ROLE as string,
  JWT_SECRET: value.JWT_SECRET as string,
  MAIL_HOST: value.MAIL_HOST as string,
  MAIL_PORT: value.MAIL_PORT as string,
  MAIL_SECURE: value.MAIL_SECURE as string,
  MAIL_SECURE_TLS: value.MAIL_SECURE_TLS as string,
  MAIL_USERNAME: value.MAIL_USERNAME as string,
  MAIL_PASSWORD: value.MAIL_PASSWORD as string,
  MAIL_FROM: value.MAIL_FROM as string,
  MAIL_FROM_NAME: value.MAIL_FROM_NAME as string,
  MAIL_REDIRECT_TO: value.MAIL_REDIRECT_TO as string,
  REDIS_URL: value.REDIS_URL as string,
  QUEUE_PREFIX: value.QUEUE_PREFIX as string,
  QUEUE_MAIL_CONCURRENCY: value.QUEUE_MAIL_CONCURRENCY as number,
  QUEUE_WORKERS: value.QUEUE_WORKERS as "on" | "off",
  QUEUE_MODE: value.QUEUE_MODE as "redis" | "direct",
  QUEUE_DIRECT_RETRY_MS: String(value.QUEUE_DIRECT_RETRY_MS).split(",").map(Number),
  RATE_LIMIT_STORE: value.RATE_LIMIT_STORE as "memory" | "postgres",
  DB_SESSION_TIMEOUTS: value.DB_SESSION_TIMEOUTS as "on" | "off",
  BULL_BOARD_USER: value.BULL_BOARD_USER as string,
  BULL_BOARD_PASSWORD: value.BULL_BOARD_PASSWORD as string,
  DOCS_USER: value.DOCS_USER as string,
  DOCS_PASSWORD: value.DOCS_PASSWORD as string,
  SEED_DEMO_PASSWORD: value.SEED_DEMO_PASSWORD as string,
  SIGNUP_MODE: value.SIGNUP_MODE as "open" | "invite_only",
  ADMIN_LOOPBACK_ONLY: value.ADMIN_LOOPBACK_ONLY as boolean,
  ADMIN_SIGNIN_CODE: value.ADMIN_SIGNIN_CODE === "" ? !value.ADMIN_LOOPBACK_ONLY : value.ADMIN_SIGNIN_CODE === "on",
  ADMIN_PANEL_URL: String(value.ADMIN_PANEL_URL || `${String(value.PUBLIC_WEB_URL).replace(/\/+$/, "")}/admin`).replace(/\/+$/, ""),
  PERMIT_PRIVATE_KEY: value.PERMIT_PRIVATE_KEY as string,
  RELEASES_DIR: value.RELEASES_DIR as string,
  RELEASE_STORAGE: value.RELEASE_STORAGE as "disk" | "blob",
  BLOB_READ_WRITE_TOKEN: value.BLOB_READ_WRITE_TOKEN as string,
  CRON_SECRET: value.CRON_SECRET as string,
  RELEASE_PUBLIC_KEYS: value.RELEASE_PUBLIC_KEYS as string,
  RELEASE_MAX_MB: value.RELEASE_MAX_MB as number,
  DOWNLOAD_URL: String(value.DOWNLOAD_URL).replace(/\/+$/, ""),
  DOWNLOAD_LIST_URL: String(value.DOWNLOAD_LIST_URL),
  AWS_S3_CDN_URL: value.AWS_S3_CDN_URL as string,
  AWS_REGION: value.AWS_REGION as string,
  AWS_ACCESS_KEY_ID: value.AWS_ACCESS_KEY_ID as string,
  AWS_SECRET_ACCESS_KEY: value.AWS_SECRET_ACCESS_KEY as string,
  AWS_S3_BUCKET: value.AWS_S3_BUCKET as string,
};

export default envs;
