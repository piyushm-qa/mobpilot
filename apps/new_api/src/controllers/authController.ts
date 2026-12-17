import { Request, Response } from "express";
import generalResponse, { fail } from "@/helpers/generalResponse";
import {
  changePassword as changePasswordService,
  confirmPasswordReset,
  logoutAll as logoutAllService,
  logoutByRefreshToken,
  refresh,
  requestPasswordReset,
  resendSigninCode as resendSigninCodeService,
  resendVerification as resendVerificationService,
  signin as signinService,
  signup as signupService,
  verifyEmail as verifyEmailService,
  verifySigninCode as verifySigninCodeService,
} from "@/services/authService";
import { RequestMeta } from "@/services/sessionService";
import { BODY_CHANNEL_CLIENTS, SessionClient } from "@/helpers/constants";
import { ADMIN_REFRESH_COOKIE, AUTH, REFRESH_COOKIE, REFRESH_COOKIE_PATH } from "@/utils/authConfig";
import envs from "@/utils/envConfig";
import { isLocalRequest } from "@/middlewares/localOnly";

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

/** The admin panel's own cookie: Strict, so no other site's page can make the browser send it. */
const setAdminRefreshCookie = (res: Response, token: string) =>
  res.cookie(ADMIN_REFRESH_COOKIE, token, {
    httpOnly: true,
    secure: envs.COOKIE_SECURE,
    sameSite: "strict",
    path: REFRESH_COOKIE_PATH,
    maxAge: AUTH.adminAbsoluteHours * 3_600_000,
  });

const clearAdminRefreshCookie = (res: Response) =>
  res.clearCookie(ADMIN_REFRESH_COOKIE, { httpOnly: true, secure: envs.COOKIE_SECURE, sameSite: "strict", path: REFRESH_COOKIE_PATH });

const notFound = (res: Response) => generalResponse(res, null, "Not found", "error", 404, "NOT_FOUND");

const usesBodyChannel = (client: unknown): boolean => (BODY_CHANNEL_CLIENTS as readonly unknown[]).includes(client);

/**
 * Body-channel clients (desktop, web_bff) send the refresh token in the body and name their
 * client (desktop when omitted); web sends the cookie. The session pins the channel.
 */
const presentedRefreshToken = (req: Request): { token?: string; client: SessionClient } => {
  // The admin panel names its client and always uses its own cookie, never the body.
  if (req.body?.client === "admin_web") return { token: req.cookies?.[ADMIN_REFRESH_COOKIE], client: "admin_web" };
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
    // Admin sign-in exists only on this PC (middlewares/localOnly.ts).
    if (req.body.client === "admin_web" && !isLocalRequest(req)) return notFound(res);
    const result = await signinService(req.body, meta(req));
    // Admin sign-in with ADMIN_SIGNIN_CODE: no session yet, the emailed code comes next.
    if ("code_required" in result) return generalResponse(res, result, "Enter the code we emailed you.", "success", 200);
    const session = result;
    // Only the desktop app gets the permit; other clients keep their answer as it was.
    const { refresh_token, permit, ...base } = session;
    const rest = req.body.client === "desktop" ? { ...base, permit } : base;
    if (req.body.client === "admin_web") {
      setAdminRefreshCookie(res, refresh_token);
      return generalResponse(res, rest, "Signed in", "success", 200);
    }
    if (usesBodyChannel(req.body.client)) {
      return generalResponse(res, { ...rest, refresh_token }, "Signed in", "success", 200);
    }
    setRefreshCookie(res, refresh_token);
    return generalResponse(res, rest, "Signed in", "success", 200);
  } catch (error) {
    return fail(res, error);
  }
};

/** Admin sign-in, second step: the emailed code opens the session and sets the admin cookie. */
export const verifySigninCode = async (req: Request, res: Response) => {
  try {
    if (!isLocalRequest(req)) return notFound(res);
    const { refresh_token, permit: _permit, ...rest } = await verifySigninCodeService(req.body, meta(req));
    setAdminRefreshCookie(res, refresh_token);
    return generalResponse(res, rest, "Signed in", "success", 200);
  } catch (error) {
    return fail(res, error);
  }
};

export const resendSigninCode = async (req: Request, res: Response) => {
  try {
    if (!isLocalRequest(req)) return notFound(res);
    const result = await resendSigninCodeService(req.body.challenge, meta(req));
    return generalResponse(res, result, "A new code is on its way.", "success", 200);
  } catch (error) {
    return fail(res, error);
  }
};

export const refreshToken = async (req: Request, res: Response) => {
  const { token, client } = presentedRefreshToken(req);
  try {
    if (client === "admin_web" && !isLocalRequest(req)) return notFound(res);
    if (!token) return generalResponse(res, null, "Your session has ended. Sign in again.", "error", 401, "UNAUTHENTICATED");
    const result = await refresh(token, client, meta(req));
    // must_change_password and the permit are for the desktop app; other answers stay as they were.
    const { refresh_token, permit, must_change_password, ...base } = result;
    const rest = client === "desktop" ? { ...base, must_change_password, permit } : base;
    if (usesBodyChannel(client)) return generalResponse(res, { ...rest, refresh_token }, "", "success", 200);
    if (client === "admin_web") {
      setAdminRefreshCookie(res, refresh_token);
      return generalResponse(res, rest, "", "success", 200);
    }
    setRefreshCookie(res, refresh_token);
    return generalResponse(res, rest, "", "success", 200);
  } catch (error) {
    if (client === "web") clearRefreshCookie(res);
    if (client === "admin_web") clearAdminRefreshCookie(res);
    return fail(res, error);
  }
};

/** Works with an expired access token: it only needs the refresh token. */
export const logout = async (req: Request, res: Response) => {
  const { token, client } = presentedRefreshToken(req);
  try {
    if (token) await logoutByRefreshToken(token, meta(req));
    if (client === "web") clearRefreshCookie(res);
    if (client === "admin_web") clearAdminRefreshCookie(res);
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

/** The signed-in person chooses a new password; a temporary one ends here. */
export const changePassword = async (req: Request, res: Response) => {
  try {
    const user = req.user as any;
    const result = await changePasswordService(
      { id: user.id, uuid: user.uuid, sessionId: user.session_id, sessionUuid: user.session_uuid, client: user.session_client },
      req.body,
      meta(req)
    );
    const data = user.session_client === "desktop" ? result : { user: result.user };
    return generalResponse(res, data, "Your password is changed.", "success", 200);
  } catch (error) {
    return fail(res, error);
  }
};
