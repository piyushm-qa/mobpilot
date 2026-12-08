import { z } from 'zod';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  PUBLIC_WEB_URL: z.string().url(),
  ALLOWED_ORIGINS: z.string().default(''),
  SMTP_URL: z.string().optional(),
  MAIL_FROM: z.string().default('MobPilot <no-reply@mobpilot.local>'),
  // Testing: send every email to this one inbox instead of its recipient. Empty = email real users.
  MAIL_REDIRECT_TO: z.union([z.string().trim().email(), z.literal('')]).default(''),
  COOKIE_SECURE: z.enum(['true', 'false']).default('false'),
  // log2 of the scrypt cost. 17 (128 MiB) in production; tests lower it to stay fast.
  PASSWORD_HASH_COST_LOG2: z.coerce.number().int().min(14).max(20).default(17),
  // Number of reverse proxies in front of the API (load balancer = 1). 0 means X-Forwarded-For is ignored.
  // Never trust it blindly: the left-most entry is set by the client.
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
});

export interface Config {
  env: 'development' | 'test' | 'production';
  host: string;
  port: number;
  databaseUrl: string;
  jwtSecret: string;
  publicWebUrl: string;
  allowedOrigins: string[];
  smtpUrl?: string;
  mailFrom: string;
  /** Testing only: every email goes to this inbox (RedirectMailer). Never set in production. */
  mailRedirectTo?: string;
  cookieSecure: boolean;
  passwordHashCostLog2: number;
  trustProxyHops: number;
  limits: {
    /** Requests per IP per window on the public auth routes. */
    authPerIp: number;
    authWindowMs: number;
  };
  auth: {
    accessTokenTtlSec: number;
    refreshSlidingDays: number;
    refreshAbsoluteDays: number;
    lockoutThreshold: number;
    lockoutAccountThreshold: number;
    lockoutWindowMin: number;
    lockoutDurationMin: number;
    verifyTokenTtlHours: number;
    resetTokenTtlMin: number;
    resendCooldownSec: number;
    signupNoticeCooldownMin: number;
    orgsPerUserPerDay: number;
    trialDays: number;
    termsVersion: string;
  };
}

export const DEFAULT_AUTH: Config['auth'] = {
  accessTokenTtlSec: 15 * 60, // SOW 5.1, architecture 3.5
  refreshSlidingDays: 30,
  refreshAbsoluteDays: 90, // Decision D12 (proposed)
  lockoutThreshold: 10, // BR-03, per account and client IP
  lockoutAccountThreshold: 50, // all IPs together, per 15 minutes
  lockoutWindowMin: 15,
  lockoutDurationMin: 15,
  verifyTokenTtlHours: 24, // BR-04
  resetTokenTtlMin: 60, // BR-04
  resendCooldownSec: 60,
  signupNoticeCooldownMin: 15,
  orgsPerUserPerDay: 3, // BR-09
  trialDays: 14, // BR-10
  termsVersion: '2026-11-draft',
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid configuration: ${issues}`);
  }
  const e = parsed.data;
  const cfg: Config = {
    env: e.NODE_ENV,
    host: e.HOST,
    port: e.PORT,
    databaseUrl: e.DATABASE_URL,
    jwtSecret: e.JWT_SECRET,
    publicWebUrl: e.PUBLIC_WEB_URL.replace(/\/+$/, ''),
    allowedOrigins: e.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
    smtpUrl: e.SMTP_URL,
    mailFrom: e.MAIL_FROM,
    ...(e.MAIL_REDIRECT_TO ? { mailRedirectTo: e.MAIL_REDIRECT_TO } : {}),
    cookieSecure: e.COOKIE_SECURE === 'true',
    passwordHashCostLog2: e.PASSWORD_HASH_COST_LOG2,
    trustProxyHops: e.TRUST_PROXY_HOPS,
    limits: { authPerIp: 20, authWindowMs: 15 * 60 * 1000 },
    auth: { ...DEFAULT_AUTH },
  };
  if (cfg.env === 'production') {
    if (!cfg.cookieSecure) throw new Error('COOKIE_SECURE must be true in production');
    if (!cfg.smtpUrl) throw new Error('SMTP_URL is required in production');
    // Verification and reset links in one shared inbox would let anyone reading it take over accounts.
    if (cfg.mailRedirectTo) throw new Error('MAIL_REDIRECT_TO must be empty in production: it sends every user\'s email to one inbox');
    if (cfg.jwtSecret.includes('change-me')) throw new Error('JWT_SECRET is still the example value');
  }
  return cfg;
}
