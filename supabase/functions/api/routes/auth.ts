import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { AppContext, AppEnv } from "../lib/context.ts";
import { metaOf, userOf } from "../lib/context.ts";
import { env } from "../lib/env.ts";
import { reply } from "../lib/http.ts";
import {
  ADMIN_REFRESH_COOKIE,
  AUTH,
  BODY_CHANNEL_CLIENTS,
  type CodeClient,
  PORTAL_REFRESH_COOKIE,
  REFRESH_COOKIE,
  REFRESH_COOKIE_PATH,
  type SessionClient,
} from "../lib/constants.ts";
import { authLimiter, changePasswordLimiter, refreshIpLimiter, refreshTokenLimiter, signinEmailLimiter } from "../lib/rateLimit.ts";
import {
  ChangePasswordSchema,
  EmailSchema,
  LinkTokenSchema,
  RefreshTokenSchema,
  ResetPasswordSchema,
  SigninCodeResendSchema,
  SigninCodeSchema,
  SigninSchema,
  SignupSchema,
} from "../lib/schemas.ts";
import { valid } from "../middleware/request.ts";
import { memberAuthAllowTemporary } from "../middleware/auth.ts";
import * as auth from "../services/auth.ts";

/**
 * MobPilot account (member) authentication, at /api/auth. Every public route is rate limited per
 * client address (20 per 15 minutes). Sign-in also counts failures per email; refresh is limited
 * per token with a generous per-address ceiling, so several people on one office network never
 * lock each other out.
 */
export const authRoutes = new Hono<AppEnv>();

const accepted = (c: AppContext, message: string) => reply(c, { status: "accepted" }, message, "success", 202);

const setRefreshCookie = (c: AppContext, token: string) =>
  setCookie(c, REFRESH_COOKIE, token, {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: "Lax",
    path: REFRESH_COOKIE_PATH,
    maxAge: AUTH.refreshSlidingDays * 86_400,
    expires: new Date(Date.now() + AUTH.refreshSlidingDays * 86_400_000),
  });

const clearRefreshCookie = (c: AppContext) =>
  deleteCookie(c, REFRESH_COOKIE, { httpOnly: true, secure: env.COOKIE_SECURE, sameSite: "Lax", path: REFRESH_COOKIE_PATH });

/**
 * The admin panel's and the organization portal's own cookies: Strict, so no other site's page can
 * make the browser send them, and one per app, so signing in to one never signs in to the other.
 */
const CODE_CLIENT_COOKIE: Record<CodeClient, string> = { admin_web: ADMIN_REFRESH_COOKIE, portal_web: PORTAL_REFRESH_COOKIE };

const isCodeClient = (client: unknown): client is CodeClient => client === "admin_web" || client === "portal_web";

const setCodeClientCookie = (c: AppContext, client: CodeClient, token: string) =>
  setCookie(c, CODE_CLIENT_COOKIE[client], token, {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: "Strict",
    path: REFRESH_COOKIE_PATH,
    maxAge: AUTH.adminAbsoluteHours * 3_600,
    expires: new Date(Date.now() + AUTH.adminAbsoluteHours * 3_600_000),
  });

const clearCodeClientCookie = (c: AppContext, client: CodeClient) =>
  deleteCookie(c, CODE_CLIENT_COOKIE[client], { httpOnly: true, secure: env.COOKIE_SECURE, sameSite: "Strict", path: REFRESH_COOKIE_PATH });

const usesBodyChannel = (client: unknown): boolean => (BODY_CHANNEL_CLIENTS as readonly unknown[]).includes(client);

/**
 * Body-channel clients (desktop, web_bff) send the refresh token in the body and name their
 * client (desktop when omitted); web sends the cookie. The session pins the channel.
 */
const presentedRefreshToken = (c: AppContext): { token?: string; client: SessionClient } => {
  const body = c.get("body") ?? {};
  // The admin panel and the portal name their client and always use their own cookie, never the body.
  const named: unknown = body.client;
  if (isCodeClient(named)) return { token: getCookie(c, CODE_CLIENT_COOKIE[named]), client: named };
  if (typeof body.refresh_token === "string" && body.refresh_token) {
    return { token: body.refresh_token, client: body.client ?? "desktop" };
  }
  return { token: getCookie(c, REFRESH_COOKIE), client: "web" };
};

/**
 * CSRF guard for the routes that read the refresh cookie (refresh-token, logout). Browsers always
 * send Origin on a POST, and a cross-site page cannot fake it, so a cookie-channel request must
 * come from an allowed origin. Desktop clients send the refresh token in the body instead.
 */
const allowedOriginForCookie = (c: AppContext): boolean => {
  const body = c.get("body") ?? {};
  if (typeof body.refresh_token === "string" && body.refresh_token.length > 0) return true;
  const origin = c.req.header("origin");
  return Boolean(origin && env.ALLOWED_ORIGINS.includes(origin));
};
const originRefused = (c: AppContext) => reply(c, null, "This origin is not allowed.", "error", 403, "ORIGIN_NOT_ALLOWED");

authRoutes.post("/signup", authLimiter(), valid("body", SignupSchema), async (c) => {
  await auth.signup(c.get("valid").body, metaOf(c));
  return accepted(c, "Check your inbox to verify your email.");
});

authRoutes.post("/verify-email", authLimiter(), valid("body", LinkTokenSchema), async (c) => {
  await auth.verifyEmail(c.get("valid").body.token, metaOf(c));
  return reply(c, { ok: true }, "Your email is verified.", "success", 200);
});

authRoutes.post("/resend-verification", authLimiter(), valid("body", EmailSchema), async (c) => {
  await auth.resendVerification(c.get("valid").body.email);
  return accepted(c, "If the email is waiting for verification, a new link is on its way.");
});

authRoutes.post("/forgot-password", authLimiter(), valid("body", EmailSchema), async (c) => {
  await auth.requestPasswordReset(c.get("valid").body.email, metaOf(c));
  return accepted(c, "If an account uses that email, a reset link is on its way.");
});

authRoutes.post("/reset-password", authLimiter(), valid("body", ResetPasswordSchema), async (c) => {
  const body = c.get("valid").body;
  await auth.confirmPasswordReset(body.token, body.password, metaOf(c));
  clearRefreshCookie(c);
  return reply(c, { ok: true }, "Your password is changed. Sign in with the new password.", "success", 200);
});

authRoutes.post("/signin", authLimiter(), signinEmailLimiter(), valid("body", SigninSchema), async (c) => {
  const body = c.get("valid").body;
  const result = await auth.signin(body, metaOf(c));
  // Admin panel and portal sign-in: no session yet, the emailed code comes next.
  if ("code_required" in result) return reply(c, result, "Enter the code we emailed you.", "success", 200);
  // Only the desktop app gets the permit; other clients keep their answer as it was.
  const { refresh_token, permit, ...base } = result;
  const rest = body.client === "desktop" ? { ...base, permit } : base;
  if (usesBodyChannel(body.client)) return reply(c, { ...rest, refresh_token }, "Signed in", "success", 200);
  setRefreshCookie(c, refresh_token);
  return reply(c, rest, "Signed in", "success", 200);
});

/** Admin panel or portal sign-in, second step: the emailed code opens the session and sets that app's cookie. */
authRoutes.post("/signin/verify-code", authLimiter(), valid("body", SigninCodeSchema), async (c) => {
  const { refresh_token, permit: _permit, client, ...rest } = await auth.verifySigninCode(c.get("valid").body, metaOf(c));
  setCodeClientCookie(c, client, refresh_token);
  return reply(c, rest, "Signed in", "success", 200);
});

authRoutes.post("/signin/resend-code", authLimiter(), valid("body", SigninCodeResendSchema), async (c) => {
  const result = await auth.resendSigninCode(c.get("valid").body.challenge, metaOf(c));
  return reply(c, result, "A new code is on its way.", "success", 200);
});

authRoutes.post("/refresh-token", refreshIpLimiter(), refreshTokenLimiter(), valid("body", RefreshTokenSchema), async (c) => {
  if (!allowedOriginForCookie(c)) return originRefused(c);
  const { token, client } = presentedRefreshToken(c);
  try {
    if (!token) return reply(c, null, "Your session has ended. Sign in again.", "error", 401, "UNAUTHENTICATED");
    const result = await auth.refresh(token, client, metaOf(c));
    // must_change_password and the permit are for the desktop app; other answers stay as they were.
    const { refresh_token, permit, must_change_password, ...base } = result;
    const rest = client === "desktop" ? { ...base, must_change_password, permit } : base;
    if (usesBodyChannel(client)) return reply(c, { ...rest, refresh_token }, "", "success", 200);
    if (isCodeClient(client)) {
      setCodeClientCookie(c, client, refresh_token);
      return reply(c, rest, "", "success", 200);
    }
    setRefreshCookie(c, refresh_token);
    return reply(c, rest, "", "success", 200);
  } catch (error) {
    if (client === "web") clearRefreshCookie(c);
    if (isCodeClient(client)) clearCodeClientCookie(c, client);
    throw error;
  }
});

/** Works with an expired access token: it only needs the refresh token. */
authRoutes.post("/logout", valid("body", RefreshTokenSchema), async (c) => {
  if (!allowedOriginForCookie(c)) return originRefused(c);
  const { token, client } = presentedRefreshToken(c);
  if (token) await auth.logoutByRefreshToken(token, metaOf(c));
  if (client === "web") clearRefreshCookie(c);
  if (isCodeClient(client)) clearCodeClientCookie(c, client);
  return reply(c, { ok: true }, "Signed out", "success", 200);
});

authRoutes.post("/logout-all", memberAuthAllowTemporary, async (c) => {
  const user = userOf(c);
  const sessions = await auth.logoutAll({ id: user.id, uuid: user.uuid }, metaOf(c));
  clearRefreshCookie(c);
  return reply(c, { ok: true, sessions }, "Signed out on every device", "success", 200);
});

/** The signed-in person chooses a new password; a temporary one ends here. */
authRoutes.post("/change-password", memberAuthAllowTemporary, changePasswordLimiter(), valid("body", ChangePasswordSchema), async (c) => {
  const user = userOf(c);
  const result = await auth.changePassword(
    { id: user.id, uuid: user.uuid, sessionId: user.session_id, sessionUuid: user.session_uuid, client: user.session_client },
    c.get("valid").body,
    metaOf(c),
  );
  const data = user.session_client === "desktop" ? result : { user: result.user };
  return reply(c, data, "Your password is changed.", "success", 200);
});
