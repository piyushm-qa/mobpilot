import { randomUUID } from 'node:crypto';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import type { Config } from './config.js';
import type { Db } from './db/pool.js';
import { ApiError } from './lib/errors.js';
import type { Mailer } from './lib/mailer.js';
import { AccessTokens } from './lib/tokens.js';
import { LocalPasswordIdentity } from './modules/auth/identity.js';
import { registerAuthRoutes } from './modules/auth/routes.js';
import { AuthService } from './modules/auth/service.js';
import { registerOrgRoutes } from './modules/orgs/routes.js';
import { OrgService } from './modules/orgs/service.js';

export interface AppDeps {
  config: Config;
  db: Db;
  mailer: Mailer;
  now?: () => Date;
  logger?: boolean;
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { config: cfg, db, mailer } = deps;
  const now = deps.now ?? (() => new Date());

  const app = Fastify({
    logger: deps.logger === false ? false : {
      level: cfg.env === 'production' ? 'info' : 'debug',
      // Never log credentials, cookies or tokens.
      redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
    },
    bodyLimit: 16 * 1024,
    genReqId: () => randomUUID(),
    // Trust exactly the configured number of proxy hops (review finding 2), never `true`.
    trustProxy: cfg.trustProxyHops > 0 ? cfg.trustProxyHops : false,
  });

  await app.register(cookie);
  await app.register(cors, {
    origin: (origin, cb) => cb(null, !origin || cfg.allowedOrigins.includes(origin) ? (origin ?? false) : false),
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-MobPilot-Client'],
    maxAge: 600,
  });
  await app.register(rateLimit, {
    global: false,
    errorResponseBuilder: (req, ctx) => ({
      statusCode: 429,
      error: { code: 'rate_limited', message: `Too many requests. Try again in ${Math.ceil(ctx.ttl / 1000)} seconds.`, requestId: String(req.id) },
    }),
  });

  // Security headers. Auth responses must never be cached.
  app.addHook('onSend', async (_req, reply) => {
    reply.header('Cache-Control', 'no-store');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Frame-Options', 'DENY');
  });

  app.setErrorHandler((err, req, reply) => {
    const requestId = String(req.id);
    if (err instanceof ZodError) {
      const issues = err.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
      return reply.code(400).send({ error: { code: 'validation_error', message: 'Check the highlighted fields.', requestId, details: { issues } } });
    }
    if (err instanceof ApiError) {
      const body: Record<string, unknown> = { code: err.code, message: err.message, requestId };
      if (err.details !== undefined) body.details = err.details;
      return reply.code(err.status).send({ error: body });
    }
    const e = err as { statusCode?: number; code?: string; message?: string };
    if (e.statusCode === 429) {
      return reply.code(429).send({ error: { code: 'rate_limited', message: e.message ?? 'Too many requests.', requestId } });
    }
    if (e.statusCode && e.statusCode >= 400 && e.statusCode < 500) {
      // Fastify client errors (bad JSON, body too large, wrong content type).
      return reply.code(e.statusCode).send({ error: { code: 'bad_request', message: 'The request could not be read.', requestId } });
    }
    req.log.error({ err }, 'unhandled error');
    return reply.code(500).send({ error: { code: 'internal_error', message: 'Something went wrong. Quote the request id if you contact support.', requestId } });
  });

  app.setNotFoundHandler((req, reply) =>
    reply.code(404).send({ error: { code: 'not_found', message: 'Not found.', requestId: String(req.id) } }));

  app.get('/cloud/v1/health', async () => {
    await db.query('SELECT 1');
    return { status: 'ok' };
  });

  const tokens = new AccessTokens(cfg.jwtSecret, cfg.auth.accessTokenTtlSec);
  const identity = new LocalPasswordIdentity(cfg.passwordHashCostLog2, {
    threshold: cfg.auth.lockoutThreshold, accountThreshold: cfg.auth.lockoutAccountThreshold, windowMin: cfg.auth.lockoutWindowMin, durationMin: cfg.auth.lockoutDurationMin,
  });
  const auth = new AuthService(db, cfg, identity, mailer, tokens, now, (err) => app.log.error({ err }, 'email delivery failed'));
  const orgs = new OrgService(db, cfg, now);
  registerAuthRoutes(app, cfg, auth);
  registerOrgRoutes(app, auth, orgs);

  return app;
}
