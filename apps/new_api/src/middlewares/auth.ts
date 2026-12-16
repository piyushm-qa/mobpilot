import { NextFunction, Request, Response } from "express";
import generalResponse from "../helpers/generalResponse";
import { verifyAccessToken } from "../services/memberTokenService";
import { authenticateSession } from "../services/sessionService";
import { isAdmin, loadAdminPrincipal } from "../services/adminAccessService";
import { isLocalRequest } from "./localOnly";
import { clock } from "../utils/clock";

/**
 * Admin panel requests (/api/admin/*). Replaces the old passport check, which read only the
 * first role and accepted 24-hour tokens that nothing could end. A request passes when:
 * - it is made on this PC (middlewares/localOnly.ts; others get the plain 404);
 * - it carries an admin access token (audience mobpilot-admin) for a live admin_web session;
 * - the account is active, not suspended, not deleted, and holds an active admin role.
 * Roles and permissions are read on every request, so a change applies at once.
 */
const authenticateAdmin =
  (options: { allowTemporaryPassword: boolean }) => async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!isLocalRequest(req)) return generalResponse(res, null, "Not found", "error", 404, "NOT_FOUND");
      const header = req.headers.authorization;
      const token = header?.startsWith("Bearer ") ? header.slice(7).trim() : "";
      const claims = token ? verifyAccessToken(token, clock.now(), "admin") : null;
      if (!claims) return generalResponse(res, null, "Sign in to continue.", "error", 401, "UNAUTHENTICATED");

      const result = await authenticateSession(claims);
      if (result.kind === "suspended") {
        return generalResponse(res, null, "Your account is suspended.", "error", 403, "ACCOUNT_SUSPENDED");
      }
      if (result.kind === "deleted") {
        return generalResponse(res, null, "This account is no longer active.", "error", 403, "ACCOUNT_DELETED");
      }
      if (result.kind !== "ok" || result.session.get("client") !== "admin_web") {
        return generalResponse(res, null, "Sign in to continue.", "error", 401, "UNAUTHENTICATED");
      }
      const { user, session } = result;
      const principal = await loadAdminPrincipal(user.get("id"));
      if (!isAdmin(principal)) {
        return generalResponse(res, null, "This account has no admin access.", "error", 403, "ADMIN_ACCESS_REQUIRED");
      }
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
        roles: principal.roles,
        permissions: principal.permissions,
        is_super_admin: principal.isSuperAdmin,
      };
      return next();
    } catch (error) {
      return next(error);
    }
  };

export const authMiddleware = authenticateAdmin({ allowTemporaryPassword: false });

/** For the admin's own account routes (who am I, change my password). */
export const authMiddlewareAllowTemporary = authenticateAdmin({ allowTemporaryPassword: true });
