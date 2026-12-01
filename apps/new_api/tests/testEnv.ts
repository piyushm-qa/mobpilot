import fs from "fs";
import path from "path";
import { parse } from "dotenv";

/** Environment for the test run: the test database, test-only limits, never the dev database. */
export const testEnv = (): Record<string, string> => {
  const file = path.join(__dirname, "..", ".env");
  const local = fs.existsSync(file) ? parse(fs.readFileSync(file)) : {};
  const pick = (name: string, fallback: string) => process.env[name] || local[name] || fallback;
  const appUrl = pick("TEST_DATABASE_URL", "postgres://mobpilot_app:mobpilot_app_dev@127.0.0.1:5433/mobpilot_api_test");
  const ownerUrl = pick("TEST_MIGRATION_DATABASE_URL", "postgres://mobpilot:mobpilot_dev@127.0.0.1:5433/mobpilot_api_test");
  if (!new URL(appUrl).pathname.endsWith("_test") || !new URL(ownerUrl).pathname.endsWith("_test")) {
    throw new Error("Test database names must end with _test: the suite drops and recreates them");
  }
  return {
    NODE_ENV: "test",
    TZ: "UTC",
    PORT: "8799",
    DATABASE_URL: appUrl,
    MIGRATION_DATABASE_URL: ownerUrl,
    DB_APP_ROLE: pick("DB_APP_ROLE", "mobpilot_app"),
    JWT_SECRET: "test-secret-that-is-long-enough-for-hs256-signing-0123456789",
    PUBLIC_WEB_URL: "http://localhost:5500",
    ALLOWED_ORIGINS: "http://localhost:5500",
    COOKIE_SECURE: "true",
    TRUST_PROXY_HOPS: "0",
    TRUSTED_PROXIES: "",
    AUTH_RATE_LIMIT_MAX: "10000",
    QUEUE_PREFIX: "mobpilot-test",
    REDIS_URL: pick("TEST_REDIS_URL", "redis://:mobpilot_dev@127.0.0.1:6379/15"),
    QUEUE_MAIL_CONCURRENCY: "2",
    BULL_BOARD_USER: "",
    BULL_BOARD_PASSWORD: "",
    SEED_DEMO_PASSWORD: "",
    MAIL_HOST: "127.0.0.1",
    MAIL_PORT: "1025",
  };
};
