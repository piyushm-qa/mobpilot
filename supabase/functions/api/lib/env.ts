/**
 * The API's settings: Supabase's own variables (SUPABASE_URL, SUPABASE_DB_URL,
 * SUPABASE_SERVICE_ROLE_KEY) and the function's secrets (`supabase secrets set`, see
 * docs/CLOUD_SERVER.md). Values are read once per function instance.
 */

const raw = (name: string, fallback = ""): string => (Deno.env.get(name) ?? fallback).trim();
const withoutSlash = (value: string) => value.replace(/\/+$/, "");
const list = (value: string) =>
  value
    .split(",")
    .map((s) => withoutSlash(s.trim()))
    .filter(Boolean);
const number = (name: string, fallback: number) => {
  const value = Number(raw(name, String(fallback)));
  return Number.isFinite(value) ? value : fallback;
};

const PUBLIC_WEB_URL = withoutSlash(raw("PUBLIC_WEB_URL", "https://mobpilot-website.vercel.app"));

export const env = {
  /** production, or test for the local end-to-end suite (supabase/tests). */
  ENVIRONMENT: raw("MOBPILOT_ENV", "production") === "test" ? ("test" as const) : ("production" as const),
  /** The website: email links, the download page and the allowed origin. */
  PUBLIC_WEB_URL,
  ALLOWED_ORIGINS: list(raw("ALLOWED_ORIGINS", PUBLIC_WEB_URL)),
  COOKIE_SECURE: raw("COOKIE_SECURE", "true") !== "false",
  /** Signs the access tokens (HS256). At least 32 characters. */
  JWT_SECRET: raw("JWT_SECRET"),
  DB_URL: raw("SUPABASE_DB_URL"),
  SUPABASE_URL: withoutSlash(raw("SUPABASE_URL")),
  SERVICE_ROLE_KEY: raw("SUPABASE_SERVICE_ROLE_KEY"),
  MAIL_HOST: raw("MAIL_HOST", "smtp.gmail.com"),
  MAIL_PORT: number("MAIL_PORT", 465),
  // Port 465 is TLS from the start; Supabase blocks 587.
  MAIL_SECURE: raw("MAIL_SECURE", "true") === "true",
  MAIL_USERNAME: raw("MAIL_USERNAME"),
  MAIL_PASSWORD: raw("MAIL_PASSWORD"),
  MAIL_FROM: raw("MAIL_FROM") || raw("MAIL_USERNAME") || "no-reply@mobpilot.local",
  MAIL_FROM_NAME: raw("MAIL_FROM_NAME", "MobPilot"),
  /** Testing: every email goes to this one inbox instead of its recipient (empty = off). */
  MAIL_REDIRECT_TO: raw("MAIL_REDIRECT_TO"),
  /** Delays before each send attempt, in ms: three tries, as the old mail queue made. */
  MAIL_RETRY_MS: raw("MAIL_RETRY_MS", "0,5000,20000")
    .split(",")
    .map((s) => Math.max(0, Number(s) || 0))
    .slice(0, 5),
  /** open = anyone may sign up on the website; invite_only = only the admin adds people. */
  SIGNUP_MODE: raw("SIGNUP_MODE", "open") === "invite_only" ? ("invite_only" as const) : ("open" as const),
  ADMIN_PANEL_URL: withoutSlash(raw("ADMIN_PANEL_URL") || `${PUBLIC_WEB_URL}/admin`),
  DOWNLOAD_URL: withoutSlash(raw("DOWNLOAD_URL") || `${PUBLIC_WEB_URL}/download`),
  /** The organization portal, for its owners and admins. */
  PORTAL_URL: withoutSlash(raw("PORTAL_URL") || `${PUBLIC_WEB_URL}/portal`),
  /** Tests only: a fake Storage API in place of <SUPABASE_URL>/storage/v1. */
  STORAGE_API_URL: withoutSlash(raw("STORAGE_API_URL")),
  /**
   * Development and tests only: the Storage address browsers open signed links at, when it is not
   * the one this function calls (locally the function reaches Storage inside Docker).
   */
  STORAGE_PUBLIC_URL: withoutSlash(raw("STORAGE_PUBLIC_URL")),
  /**
   * Files synced from desktop apps stop uploading above this many bytes in all (STORAGE_FULL); text
   * keeps syncing. 900 MB while the Supabase project is on the free plan (1 GB of Storage).
   */
  FILE_STORAGE_LIMIT_BYTES: number("FILE_STORAGE_LIMIT_BYTES", 900 * 1024 * 1024),
  /** Installers listed elsewhere (a downloads.json), merged into /api/app/downloads (empty = off). */
  DOWNLOAD_LIST_URL: raw("DOWNLOAD_LIST_URL"),
  /** Ed25519 key (base64 PKCS#8 DER) that signs the desktop app's permit. */
  PERMIT_PRIVATE_KEY: raw("PERMIT_PRIVATE_KEY"),
  /** Vercel Blob, where the installers are kept (empty = releases are off). */
  BLOB_READ_WRITE_TOKEN: raw("BLOB_READ_WRITE_TOKEN"),
  /** Tests only: a fake Blob API (the same override the Vercel Blob library reads). */
  BLOB_API_URL: withoutSlash(raw("VERCEL_BLOB_API_URL")),
  /** Bearer secret of the daily clean-up call (empty = the route answers 404). */
  CRON_SECRET: raw("CRON_SECRET"),
  /** Ed25519 public keys (base64 SPKI DER, comma-separated) that may sign a release manifest. */
  RELEASE_PUBLIC_KEYS: raw("RELEASE_PUBLIC_KEYS"),
  RELEASE_MAX_MB: number("RELEASE_MAX_MB", 500),
  /** Set by the website's Vercel route (deploy/vercel/deploy.mjs), which also passes on the visitor's address. */
  PROXY_SECRET: raw("PROXY_SECRET"),
  /** bcrypt cost of passwords set here (12; the local test suite uses 4). */
  BCRYPT_COST: Math.min(15, Math.max(4, number("BCRYPT_COST", 12))),
  /** Tests only: raises the per-IP limits of the sign-in routes (0 = the normal limits). */
  AUTH_RATE_LIMIT_MAX: number("AUTH_RATE_LIMIT_MAX", 0),
};

/**
 * What is missing or unsafe. The API answers 503 until the list is empty, and logs only the names,
 * never a value.
 */
export const configProblems = (): string[] => {
  const problems: string[] = [];
  if (env.JWT_SECRET.length < 32) problems.push("JWT_SECRET must be at least 32 characters");
  if (!env.DB_URL) problems.push("SUPABASE_DB_URL is missing");
  if (!env.SUPABASE_URL || !env.SERVICE_ROLE_KEY) problems.push("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are needed");
  if (env.ENVIRONMENT === "production") {
    if (!env.COOKIE_SECURE) problems.push("COOKIE_SECURE can't be false");
    if (!env.MAIL_USERNAME || !env.MAIL_PASSWORD) problems.push("MAIL_USERNAME and MAIL_PASSWORD are needed");
    if (!env.PERMIT_PRIVATE_KEY) problems.push("PERMIT_PRIVATE_KEY is needed for desktop sign-in");
    // Every request comes through the website's Vercel route, which names the visitor's address.
    if (!env.PROXY_SECRET) problems.push("PROXY_SECRET is needed to read visitors' addresses");
    if (env.BCRYPT_COST < 10) problems.push("BCRYPT_COST must be at least 10");
    if (env.BLOB_API_URL) problems.push("VERCEL_BLOB_API_URL is for tests only");
    if (env.AUTH_RATE_LIMIT_MAX) problems.push("AUTH_RATE_LIMIT_MAX is for tests only");
    if (env.STORAGE_API_URL) problems.push("STORAGE_API_URL is for tests only");
    if (env.STORAGE_PUBLIC_URL) problems.push("STORAGE_PUBLIC_URL is for development and tests only");
  }
  if (env.CRON_SECRET && env.CRON_SECRET.length < 16) problems.push("CRON_SECRET must be at least 16 characters");
  if (env.PROXY_SECRET && env.PROXY_SECRET.length < 32) problems.push("PROXY_SECRET must be at least 32 characters");
  return problems;
};
