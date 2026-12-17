import type { MiddlewareHandler } from "hono";
import type { AppEnv, RequestUser } from "../lib/context.ts";
import { reply } from "../lib/http.ts";
import { bearerToken, verifyAccessToken } from "../services/tokens.ts";
import { authenticateSession } from "../services/sessions.ts";
import { hasPermissions, isAdmin, loadAdminPrincipal } from "../services/adminAccess.ts";

const BLOCKED = {
  suspended: { status: 403, code: "ACCOUNT_SUSPENDED", message: "Your account is suspended. Contact support." },
  deleted: { status: 403, code: "ACCOUNT_DELETED", message: "This account is no longer active. Contact support." },
  desktop_access_required: {
    status: 403,
    code: "DESKTOP_ACCESS_REQUIRED",
    message: "This account can't use the MobPilot app. Ask your admin to turn on access.",
  },
} as const;

const signIn = (c: Parameters<MiddlewareHandler<AppEnv>>[0]) => reply(c, null, "Sign in to continue.", "error", 401, "UNAUTHENTICATED");

/**
 * A MobPilot account (member) request: a valid member access token for a live session of an
 * active account. Invalid, expired, revoked and admin-panel tokens all get the same 401
 * UNAUTHENTICATED; a blocked account gets 403 ACCOUNT_SUSPENDED, ACCOUNT_DELETED or (desktop
 * sessions) DESKTOP_ACCESS_REQUIRED. While the password is a temporary one, only the routes that
 * allow it answer; the rest give 403 PASSWORD_CHANGE_REQUIRED.
 */
const authenticateMember = (options: { allowTemporaryPassword: boolean }): MiddlewareHandler<AppEnv> => async (c, next) => {
  const token = bearerToken(c.req.header("authorization"));
  const claims = token ? await verifyAccessToken(token, "member") : null;
  if (!claims) return signIn(c);
  const result = await authenticateSession(claims);
  if (result.kind === "invalid") return signIn(c);
  if (result.kind !== "ok") {
    const blocked = BLOCKED[result.kind];
    return reply(c, null, blocked.message, "error", blocked.status, blocked.code);
  }
  const { user, session } = result;
  const mustChangePassword = Boolean(user.temp_password_expires_at);
  if (mustChangePassword && !options.allowTemporaryPassword) {
    return reply(c, null, "Choose your own password to continue.", "error", 403, "PASSWORD_CHANGE_REQUIRED");
  }
  const requestUser: RequestUser = {
    id: user.id,
    uuid: user.uuid,
    email: user.email,
    first_name: user.first_name,
    last_name: user.last_name,
    email_verified: Boolean(user.email_verified_at),
    must_change_password: mustChangePassword,
    session_id: session.id,
    session_uuid: session.uuid,
    session_client: session.client,
    roles: [],
  };
  c.set("user", requestUser);
  return next();
};

export const memberAuth = authenticateMember({ allowTemporaryPassword: false });

/** For the few routes a person with a temporary password still needs: self, change password, sign out. */
export const memberAuthAllowTemporary = authenticateMember({ allowTemporaryPassword: true });

/**
 * Admin panel requests (/api/admin/*). A request passes when it carries an admin access token
 * (audience mobpilot-admin) for a live admin_web session, which only the emailed code opens, and
 * the account is active, not suspended, not deleted, and holds an active admin role. Roles and
 * permissions are read on every request, so a change applies at once.
 */
const authenticateAdmin = (options: { allowTemporaryPassword: boolean }): MiddlewareHandler<AppEnv> => async (c, next) => {
  const token = bearerToken(c.req.header("authorization"));
  const claims = token ? await verifyAccessToken(token, "admin") : null;
  if (!claims) return signIn(c);
  const result = await authenticateSession(claims);
  if (result.kind === "suspended") return reply(c, null, "Your account is suspended.", "error", 403, "ACCOUNT_SUSPENDED");
  if (result.kind === "deleted") return reply(c, null, "This account is no longer active.", "error", 403, "ACCOUNT_DELETED");
  if (result.kind !== "ok" || result.session.client !== "admin_web") return signIn(c);
  const { user, session } = result;
  const principal = await loadAdminPrincipal(user.id);
  if (!isAdmin(principal)) return reply(c, null, "This account has no admin access.", "error", 403, "ADMIN_ACCESS_REQUIRED");
  const mustChangePassword = Boolean(user.temp_password_expires_at);
  if (mustChangePassword && !options.allowTemporaryPassword) {
    return reply(c, null, "Choose your own password to continue.", "error", 403, "PASSWORD_CHANGE_REQUIRED");
  }
  c.set("user", {
    id: user.id,
    uuid: user.uuid,
    email: user.email,
    first_name: user.first_name,
    last_name: user.last_name,
    email_verified: Boolean(user.email_verified_at),
    must_change_password: mustChangePassword,
    session_id: session.id,
    session_uuid: session.uuid,
    session_client: session.client,
    roles: principal.roles,
    permissions: principal.permissions,
    is_super_admin: principal.isSuperAdmin,
  });
  return next();
};

export const adminAuth = authenticateAdmin({ allowTemporaryPassword: false });

/** For the admin's own account routes (who am I, change my password). */
export const adminAuthAllowTemporary = authenticateAdmin({ allowTemporaryPassword: true });

/** Admin permission check, after adminAuth. Every active role counts and a super admin has every permission. */
export const perm = (moduleKey: string, actions: string[]): MiddlewareHandler<AppEnv> => async (c, next) => {
  const user = c.get("user");
  if (!user?.permissions) return signIn(c);
  const allowed = hasPermissions({ roles: user.roles, isSuperAdmin: Boolean(user.is_super_admin), permissions: user.permissions }, moduleKey, actions);
  if (!allowed) return reply(c, null, "You don't have permission to do this.", "error", 403, "FORBIDDEN");
  return next();
};
