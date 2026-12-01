import { NextFunction, Request, Response } from "express";
import generalResponse from "../helpers/generalResponse";
import { verifyAccessToken } from "../services/memberTokenService";
import { authenticateSession } from "../services/sessionService";
import { clock } from "../utils/clock";

/**
 * Authenticates a MobPilot account (member) request: a valid member access token for a live
 * session of an active account. Invalid, expired, revoked and admin-panel tokens all get the same
 * 401 UNAUTHENTICATED; a blocked account gets 403 ACCOUNT_SUSPENDED or ACCOUNT_DELETED.
 * Applied at router level (.claude/docs/security.md:40-48).
 */
export const memberAuth = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const header = req.headers.authorization;
    const token = header?.startsWith("Bearer ") ? header.slice(7).trim() : "";
    const claims = token ? verifyAccessToken(token, clock.now()) : null;
    if (!claims) return generalResponse(res, null, "Sign in to continue.", "error", 401, "UNAUTHENTICATED");

    const result = await authenticateSession(claims);
    if (result.kind === "invalid") return generalResponse(res, null, "Sign in to continue.", "error", 401, "UNAUTHENTICATED");
    if (result.kind === "suspended") {
      return generalResponse(res, null, "Your account is suspended. Contact support.", "error", 403, "ACCOUNT_SUSPENDED");
    }
    if (result.kind === "deleted") {
      return generalResponse(res, null, "This account is no longer active. Contact support.", "error", 403, "ACCOUNT_DELETED");
    }

    const { user, session } = result;
    req.user = {
      id: user.get("id"),
      uuid: user.get("uuid"),
      email: user.get("email"),
      first_name: user.get("first_name"),
      last_name: user.get("last_name"),
      email_verified: Boolean(user.get("email_verified_at")),
      is_active: user.get("is_active"),
      is_verified: user.get("is_verified"),
      is_suspended: user.get("is_suspended"),
      session_id: session.get("id"),
      session_uuid: session.get("uuid"),
      roles: [],
    } as any;
    return next();
  } catch (error) {
    return next(error);
  }
};
