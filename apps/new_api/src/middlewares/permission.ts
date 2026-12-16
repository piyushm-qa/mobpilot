import { NextFunction, Request, Response } from "express";
import generalResponse from "../helpers/generalResponse";
import { hasPermissions } from "../services/adminAccessService";

/**
 * Admin permission check, after authMiddleware. Every active role counts and a super admin has
 * every permission. Call it with literal arguments: `npm run seed:verify` reads them from the
 * route files to check each one has a permission row.
 */
export const checkPermissions = (moduleKey: string, actions: string[]) => (req: Request, res: Response, next: NextFunction) => {
  const user = req.user;
  if (!user?.permissions) return generalResponse(res, null, "Sign in to continue.", "error", 401, "UNAUTHENTICATED");
  const allowed = hasPermissions(
    { roles: user.roles, isSuperAdmin: Boolean(user.is_super_admin), permissions: user.permissions },
    moduleKey,
    actions
  );
  if (!allowed) return generalResponse(res, null, "You don't have permission to do this.", "error", 403, "FORBIDDEN");
  return next();
};
