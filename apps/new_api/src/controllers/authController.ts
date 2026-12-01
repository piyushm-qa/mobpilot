import { Request, Response } from "express";
import generalResponse, { fail } from "@/helpers/generalResponse";
import {
  confirmPasswordReset,
  logoutAll as logoutAllService,
  logoutByRefreshToken,
  refresh,
  requestPasswordReset,
  resendVerification as resendVerificationService,
  signin as signinService,
  signup as signupService,
  verifyEmail as verifyEmailService,
} from "@/services/authService";
import { RequestMeta } from "@/services/sessionService";
import { BODY_CHANNEL_CLIENTS, SessionClient } from "@/helpers/constants";
import { AUTH, REFRESH_COOKIE, REFRESH_COOKIE_PATH } from "@/utils/authConfig";
import envs from "@/utils/envConfig";

const meta = (req: Request): RequestMeta => ({ ip: req.ip, userAgent: req.headers["user-agent"] });

const accepted = (res: Response, message: string) => generalResponse(res, { status: "accepted" }, message, "success", 202);

const setRefreshCookie = (res: Response, token: string) =>
  res.cookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    secure: envs.COOKIE_SECURE,
    sameSite: "lax",
    path: REFRESH_COOKIE_PATH,
    maxAge: AUTH.refreshSlidingDays * 86_400_000,
  });

const clearRefreshCookie = (res: Response) =>
  res.clearCookie(REFRESH_COOKIE, { httpOnly: true, secure: envs.COOKIE_SECURE, sameSite: "lax", path: REFRESH_COOKIE_PATH });

const usesBodyChannel = (client: unknown): boolean => (BODY_CHANNEL_CLIENTS as readonly unknown[]).includes(client);

/**
 * Body-channel clients (desktop, web_bff) send the refresh token in the body and name their
 * client (desktop when omitted); web sends the cookie. The session pins the channel.
 */
const presentedRefreshToken = (req: Request): { token?: string; client: SessionClient } => {
  if (typeof req.body?.refresh_token === "string" && req.body.refresh_token) {
    return { token: req.body.refresh_token, client: req.body.client ?? "desktop" };
  }
  return { token: req.cookies?.[REFRESH_COOKIE], client: "web" };
};

export const signup = async (req: Request, res: Response) => {
  try {
    await signupService(req.body, meta(req));
    return accepted(res, "Check your inbox to verify your email.");
  } catch (error) {
    return fail(res, error);
  }
};

export const verifyEmail = async (req: Request, res: Response) => {
  try {
    await verifyEmailService(req.body.token, meta(req));
    return generalResponse(res, { ok: true }, "Your email is verified.", "success", 200);
  } catch (error) {
    return fail(res, error);
  }
};

export const resendVerification = async (req: Request, res: Response) => {
  try {
    await resendVerificationService(req.body.email);
    return accepted(res, "If the email is waiting for verification, a new link is on its way.");
  } catch (error) {
    return fail(res, error);
  }
};

export const forgotPassword = async (req: Request, res: Response) => {
  try {
    await requestPasswordReset(req.body.email, meta(req));
    return accepted(res, "If an account uses that email, a reset link is on its way.");
  } catch (error) {
    return fail(res, error);
  }
};

export const resetPassword = async (req: Request, res: Response) => {
  try {
    await confirmPasswordReset(req.body.token, req.body.password, meta(req));
    clearRefreshCookie(res);
    return generalResponse(res, { ok: true }, "Your password is changed. Sign in with the new password.", "success", 200);
  } catch (error) {
    return fail(res, error);
  }
};

export const signin = async (req: Request, res: Response) => {
  try {
    const session = await signinService(req.body, meta(req));
    const { refresh_token, ...rest } = session;
    if (usesBodyChannel(req.body.client)) {
      return generalResponse(res, { ...rest, refresh_token }, "Signed in", "success", 200);
    }
    setRefreshCookie(res, refresh_token);
    return generalResponse(res, rest, "Signed in", "success", 200);
  } catch (error) {
    return fail(res, error);
  }
};

export const refreshToken = async (req: Request, res: Response) => {
  const { token, client } = presentedRefreshToken(req);
  try {
    if (!token) return generalResponse(res, null, "Your session has ended. Sign in again.", "error", 401, "UNAUTHENTICATED");
    const result = await refresh(token, client, meta(req));
    const { refresh_token, ...rest } = result;
    if (usesBodyChannel(client)) return generalResponse(res, { ...rest, refresh_token }, "", "success", 200);
    setRefreshCookie(res, refresh_token);
    return generalResponse(res, rest, "", "success", 200);
  } catch (error) {
    if (client === "web") clearRefreshCookie(res);
    return fail(res, error);
  }
};

/** Works with an expired access token: it only needs the refresh token. */
export const logout = async (req: Request, res: Response) => {
  const { token, client } = presentedRefreshToken(req);
  try {
    if (token) await logoutByRefreshToken(token, meta(req));
    if (client === "web") clearRefreshCookie(res);
    return generalResponse(res, { ok: true }, "Signed out", "success", 200);
  } catch (error) {
    return fail(res, error);
  }
};

export const logoutAll = async (req: Request, res: Response) => {
  try {
    const user = req.user as any;
    const sessions = await logoutAllService({ id: user.id, uuid: user.uuid }, meta(req));
    clearRefreshCookie(res);
    return generalResponse(res, { ok: true, sessions }, "Signed out on every device", "success", 200);
  } catch (error) {
    return fail(res, error);
  }
};
