import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../../config.js';
import {
  AcceptedResponse, DesktopRefreshBody, EmailBody, LoginBody, OkResponse, ResetConfirmBody, SignupBody, TokenBody,
} from '../../contracts.js';
import { ApiError, Errors } from '../../lib/errors.js';
import type { UserDto } from '../../contracts.js';
import { checkPassword } from './password-policy.js';
import { toUserDto, type AuthService, type RequestMeta } from './service.js';

/**
 * Validates the sign-up body and the password rules together, so the form can show every problem
 * at once instead of one round trip per mistake.
 */
function parseSignup(raw: unknown) {
  const parsed = SignupBody.safeParse(raw);
  const issues = parsed.success ? [] : parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
  const body = (raw ?? {}) as { password?: unknown; email?: unknown };
  if (typeof body.password === 'string' && !issues.some((i) => i.path === 'password')) {
    issues.push(...checkPassword(body.password, typeof body.email === 'string' ? body.email : ''));
  }
  if (issues.length || !parsed.success) throw new ApiError(400, 'validation_error', 'Check the highlighted fields.', { issues });
  return parsed.data;
}

export const REFRESH_COOKIE = 'mp_rt';
const REFRESH_COOKIE_PATH = '/cloud/v1/auth';

declare module 'fastify' {
  interface FastifyRequest {
    auth?: { userId: string; sessionId: string; emailVerified: boolean; user: UserDto };
  }
}

export function meta(req: FastifyRequest): RequestMeta {
  return { ip: req.ip, userAgent: req.headers['user-agent'] };
}

/** preHandler: requires a valid access token for a live session. */
export function requireUser(auth: AuthService) {
  return async (req: FastifyRequest): Promise<void> => {
    const header = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) throw Errors.unauthorized();
    const resolved = await auth.authenticate(token);
    if (!resolved) throw Errors.unauthorized();
    req.auth = {
      userId: resolved.user.id,
      sessionId: resolved.sessionId,
      emailVerified: resolved.user.email_verified_at !== null,
      user: toUserDto(resolved.user),
    };
  };
}

/**
 * Cookie-authenticated routes (refresh, logout) are a CSRF target. They require the custom
 * `X-MobPilot-Client` header, which a cross-site form cannot send and which forces a CORS preflight,
 * and, when the browser sends an Origin, that it is on the allow-list.
 */
function requireClientHeader(cfg: Config, req: FastifyRequest): 'web' | 'desktop' {
  const client = req.headers['x-mobpilot-client'];
  if (client !== 'web' && client !== 'desktop') {
    throw new ApiError(403, 'client_header_required', 'Missing or invalid X-MobPilot-Client header.');
  }
  const origin = req.headers.origin;
  if (client === 'web' && origin && !cfg.allowedOrigins.includes(origin)) {
    throw new ApiError(403, 'origin_not_allowed', 'This origin is not allowed.');
  }
  return client;
}

function setRefreshCookie(cfg: Config, reply: FastifyReply, token: string): void {
  reply.setCookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    secure: cfg.cookieSecure,
    sameSite: 'lax',
    path: REFRESH_COOKIE_PATH,
    maxAge: cfg.auth.refreshSlidingDays * 86_400,
  });
}

function clearRefreshCookie(cfg: Config, reply: FastifyReply): void {
  reply.clearCookie(REFRESH_COOKIE, { httpOnly: true, secure: cfg.cookieSecure, sameSite: 'lax', path: REFRESH_COOKIE_PATH });
}

export function registerAuthRoutes(app: FastifyInstance, cfg: Config, auth: AuthService): void {
  const strict = { rateLimit: { max: cfg.limits.authPerIp, timeWindow: cfg.limits.authWindowMs } };
  const accepted = AcceptedResponse.parse({ status: 'accepted' });

  // ---------------- public (no session) ----------------

  app.post('/cloud/v1/public/signup', { config: strict }, async (req, reply) => {
    const body = parseSignup(req.body);
    await auth.signup(body, meta(req));
    return reply.code(202).send(accepted);
  });

  app.post('/cloud/v1/public/verify-email', { config: strict }, async (req) => {
    const { token } = TokenBody.parse(req.body);
    await auth.verifyEmail(token, meta(req));
    return OkResponse.parse({ ok: true });
  });

  app.post('/cloud/v1/public/verify-email/resend', { config: strict }, async (req, reply) => {
    const { email } = EmailBody.parse(req.body);
    await auth.resendVerification(email);
    return reply.code(202).send(accepted);
  });

  app.post('/cloud/v1/public/password-reset', { config: strict }, async (req, reply) => {
    const { email } = EmailBody.parse(req.body);
    await auth.requestPasswordReset(email, meta(req));
    return reply.code(202).send(accepted);
  });

  app.post('/cloud/v1/public/password-reset/confirm', { config: strict }, async (req, reply) => {
    const { token, password } = ResetConfirmBody.parse(req.body);
    await auth.confirmPasswordReset(token, password, meta(req));
    clearRefreshCookie(cfg, reply);
    return OkResponse.parse({ ok: true });
  });

  // ---------------- sign-in and sessions ----------------

  // Interim password sign-in for the local identity provider. When the managed provider (D3) is added,
  // the browser flow moves to /auth/authorize + PKCE (workflows 01 and 03) and this route is retired.
  app.post('/cloud/v1/auth/login', { config: strict }, async (req, reply) => {
    const body = LoginBody.parse(req.body);
    const s = await auth.login(body, meta(req));
    const base = { accessToken: s.accessToken, tokenType: 'Bearer' as const, expiresIn: s.expiresIn, user: s.user };
    if (body.client === 'desktop') return { ...base, refreshToken: s.refreshToken };
    setRefreshCookie(cfg, reply, s.refreshToken);
    return base;
  });

  app.post('/cloud/v1/auth/token', { config: strict }, async (req, reply) => {
    const client = requireClientHeader(cfg, req);
    const presented = client === 'desktop'
      ? DesktopRefreshBody.parse(req.body).refreshToken
      : req.cookies[REFRESH_COOKIE];
    if (!presented) throw new ApiError(401, 'invalid_session', 'Your session has ended. Sign in again.');
    try {
      const r = await auth.refresh(presented, meta(req));
      const base = { accessToken: r.accessToken, tokenType: 'Bearer' as const, expiresIn: r.expiresIn };
      if (client === 'desktop') return { ...base, refreshToken: r.refreshToken };
      setRefreshCookie(cfg, reply, r.refreshToken);
      return base;
    } catch (err) {
      if (client === 'web') clearRefreshCookie(cfg, reply);
      throw err;
    }
  });

  app.post('/cloud/v1/auth/logout', async (req, reply) => {
    const client = requireClientHeader(cfg, req);
    const presented = client === 'desktop'
      ? DesktopRefreshBody.safeParse(req.body).data?.refreshToken
      : req.cookies[REFRESH_COOKIE];
    if (presented) await auth.logoutByRefreshToken(presented, meta(req));
    if (client === 'web') clearRefreshCookie(cfg, reply);
    return OkResponse.parse({ ok: true });
  });

  app.post('/cloud/v1/auth/logout-all', { preHandler: requireUser(auth) }, async (req, reply) => {
    await auth.logoutAll(req.auth!.userId, meta(req));
    clearRefreshCookie(cfg, reply);
    return OkResponse.parse({ ok: true });
  });

  // ---------------- me ----------------

  app.get('/cloud/v1/me', { preHandler: requireUser(auth) }, async (req) => req.auth!.user);
}
