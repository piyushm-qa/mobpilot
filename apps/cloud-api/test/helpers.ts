import pg from 'pg';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { buildApp } from '../src/app.js';
import { DEFAULT_AUTH, type Config } from '../src/config.js';
import { createPool, type Db } from '../src/db/pool.js';
import { migrate } from '../src/db/migrate.js';
import { MemoryMailer, type MailMessage } from '../src/lib/mailer.js';

// Local docker-compose defaults. CI can override them.
export const OWNER_URL = process.env.CLOUD_TEST_OWNER_URL ?? 'postgres://mobpilot:mobpilot_dev@127.0.0.1:5433/mobpilot_cloud_test';
export const APP_URL = process.env.CLOUD_TEST_APP_URL ?? 'postgres://mobpilot_app:mobpilot_app_dev@127.0.0.1:5433/mobpilot_cloud_test';
export const WEB = 'http://localhost:5500';

/**
 * In the cloud-api suite (CLOUD_TEST_REQUIRE_DB=1) the database must be reachable: a missing database
 * is a failure, not a skip. Everywhere else the database suites are skipped with a clear message.
 */
export async function hasDatabase(): Promise<boolean> {
  if (process.env.CLOUD_TEST_REQUIRE_DB !== '1') {
    // Root `npm test` runs files in parallel; these suites share one database, so they run only via
    // `npm -w @mobpilot/cloud-api test` (sequential, database required).
    console.warn('[cloud-api] database tests skipped here. Run `docker compose up -d` then `npm -w @mobpilot/cloud-api test`.');
    return false;
  }
  const c = new pg.Client({ connectionString: OWNER_URL, connectionTimeoutMillis: 2000 });
  try {
    await c.connect();
    await c.end();
    return true;
  } catch (err) {
    throw new Error(`Test database not reachable at ${OWNER_URL}. Run \`docker compose up -d\` first. (${(err as Error).message})`);
  }
}

/** Drops and recreates the test schema, then applies every migration as the owner role. */
export async function resetDatabase(): Promise<void> {
  const c = new pg.Client({ connectionString: OWNER_URL });
  await c.connect();
  try {
    await c.query('DROP SCHEMA public CASCADE');
    await c.query('CREATE SCHEMA public');
  } finally {
    await c.end();
  }
  await migrate(OWNER_URL);
}

export function testConfig(over: Partial<Config> = {}): Config {
  return {
    env: 'test',
    host: '127.0.0.1',
    port: 0,
    databaseUrl: APP_URL,
    jwtSecret: 'test-secret-that-is-long-enough-for-hs256-signing-0123456789',
    publicWebUrl: WEB,
    allowedOrigins: [WEB],
    mailFrom: 'MobPilot <no-reply@test.local>',
    cookieSecure: true,
    passwordHashCostLog2: 14, // fast in tests; production default is 17
    trustProxyHops: 0,
    limits: { authPerIp: 10_000, authWindowMs: 60_000 },
    auth: { ...DEFAULT_AUTH },
    ...over,
  };
}

export class Clock {
  offsetMs = 0;
  now = (): Date => new Date(Date.now() + this.offsetMs);
  advance(ms: number): void {
    this.offsetMs += ms;
  }
}

export interface TestApp {
  app: FastifyInstance;
  mailer: MemoryMailer;
  db: Db;
  clock: Clock;
  close(): Promise<void>;
}

export async function makeApp(cfg: Partial<Config> = {}): Promise<TestApp> {
  const mailer = new MemoryMailer();
  const db = createPool(APP_URL);
  const clock = new Clock();
  const app = await buildApp({ config: testConfig(cfg), db, mailer, now: clock.now, logger: false });
  await app.ready();
  return { app, mailer, db, clock, close: async () => { await app.close(); await db.end(); } };
}

/** Pulls the `#token=` value out of the last email sent to `email`. */
export function tokenFrom(mailer: MemoryMailer, email: string): string {
  const msg: MailMessage | undefined = mailer.to(email).at(-1);
  if (!msg) throw new Error(`no email sent to ${email}`);
  const m = /#token=([A-Za-z0-9_-]+)/.exec(msg.text);
  if (!m) throw new Error(`no token in email "${msg.subject}"`);
  return m[1]!;
}

export const PASSWORD = 'correct horse battery staple';

let counter = 0;
export function uniqueEmail(tag = 'user'): string {
  counter += 1;
  return `${tag}.${Date.now().toString(36)}.${counter}@example.test`;
}

export function refreshCookie(res: LightMyRequestResponse): string | undefined {
  return res.cookies.find((c) => c.name === 'mp_rt')?.value;
}

export async function signupAndVerify(t: TestApp, email = uniqueEmail(), name = 'Test User'): Promise<string> {
  const s = await t.app.inject({ method: 'POST', url: '/cloud/v1/public/signup', payload: { name, email, password: PASSWORD, acceptTerms: true } });
  if (s.statusCode !== 202) throw new Error(`signup failed: ${s.statusCode} ${s.body}`);
  const v = await t.app.inject({ method: 'POST', url: '/cloud/v1/public/verify-email', payload: { token: tokenFrom(t.mailer, email) } });
  if (v.statusCode !== 200) throw new Error(`verify failed: ${v.statusCode} ${v.body}`);
  return email;
}

export async function login(t: TestApp, email: string, password = PASSWORD): Promise<{ accessToken: string; cookie: string }> {
  const r = await t.app.inject({ method: 'POST', url: '/cloud/v1/auth/login', payload: { email, password } });
  if (r.statusCode !== 200) throw new Error(`login failed: ${r.statusCode} ${r.body}`);
  return { accessToken: r.json().accessToken, cookie: refreshCookie(r)! };
}

export function bearer(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}` };
}
