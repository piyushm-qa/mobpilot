import { NextFunction, Request, Response } from "express";
import generalResponse from "../helpers/generalResponse";
import { verifyAccessToken } from "../services/memberTokenService";
import { authenticateSession } from "../services/sessionService";
import { clock } from "../utils/clock";

const BLOCKED = {
  suspended: { status: 403, code: "ACCOUNT_SUSPENDED", message: "Your account is suspended. Contact support." },
  deleted: { status: 403, code: "ACCOUNT_DELETED", message: "This account is no longer active. Contact support." },
  desktop_access_required: {
    status: 403,
    code: "DESKTOP_ACCESS_REQUIRED",
    message: "This account can't use the MobPilot app. Ask your admin to turn on access.",
  },
} as const;

/**
 * Authenticates a MobPilot account (member) request: a valid member access token for a live
 * session of an active account. Invalid, expired, revoked and admin-panel tokens all get the same
 * 401 UNAUTHENTICATED; a blocked account gets 403 ACCOUNT_SUSPENDED, ACCOUNT_DELETED or (desktop
 * sessions) DESKTOP_ACCESS_REQUIRED. While the password is a temporary one, only the routes that
 * allow it answer; the rest give 403 PASSWORD_CHANGE_REQUIRED.
 * Applied at router level (.claude/docs/security.md:40-48).
 */
const authenticateMember =
  (options: { allowTemporaryPassword: boolean }) => async (req: Request, res: Response, next: NextFunction) => {
    try {
      const header = req.headers.authorization;
      const token = header?.startsWith("Bearer ") ? header.slice(7).trim() : "";
      const claims = token ? verifyAccessToken(token, clock.now(), "member") : null;
      if (!claims) return generalResponse(res, null, "Sign in to continue.", "error", 401, "UNAUTHENTICATED");

      const result = await authenticateSession(claims);
      if (result.kind === "invalid") return generalResponse(res, null, "Sign in to continue.", "error", 401, "UNAUTHENTICATED");
      if (result.kind !== "ok") {
        const blocked = BLOCKED[result.kind];
        return generalResponse(res, null, blocked.message, "error", blocked.status, blocked.code);
      }

      const { user, session } = result;
      const mustChangePassword = Boolean(user.get("temp_password_expires_at"));
      if (mustChangePassword && !options.allowTemporaryPassword) {
        return generalResponse(res, null, "Choose your own password to continue.", "error", 403, "PASSWORD_CHANGE_REQUIRED");
      }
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
        must_change_password: mustChangePassword,
        session_id: session.get("id"),
        session_uuid: session.get("uuid"),
        session_client: session.get("client"),
        roles: [],
      } as any;
      return next();
    } catch (error) {
      return next(error);
    }
  };

export const memberAuth = authenticateMember({ allowTemporaryPassword: false });

/** For the few routes a person with a temporary password still needs: self, change password, sign out. */
export const memberAuthAllowTemporary = authenticateMember({ allowTemporaryPassword: true });
