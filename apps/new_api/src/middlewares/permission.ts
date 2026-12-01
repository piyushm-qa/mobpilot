import { NextFunction, Request, Response } from "express";
import generalResponse from "../helpers/generalResponse";
import { RequestUserType } from "../types/users";

export const checkPermissions = (
  moduleKey: string,
  requiredPermissions: string[]
) => {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = req.user as RequestUserType;

      // Check if user exists and has role
      if (!user?.roles) {
        return generalResponse(res, null, "Unauthorized", "error", 401);
      }

      const userRole = user.roles?.[0];

      // Find the required module
      const targetModule = userRole.modules.find(
        (module: any) => module.key === moduleKey
      );
      if (!targetModule) {
        return generalResponse(res, null, `Unauthorized`, "error", 403);
      }

      // Check if user has all required permissions for the module
      const missingPermissions = requiredPermissions.filter(
        (permission) =>
          !targetModule.permissions.some(
            (p: any) => p.key === `${moduleKey}.${permission}`
          )
      );

      if (missingPermissions.length > 0) {
        return generalResponse(res, null, `Unauthorized`, "error", 403);
      }

      next();
    } catch (error) {
      console.error("Permission check error:", error);
      return generalResponse(
        res,
        null,
        "Internal server error during permission check",
        "error",
        500
      );
    }
  };
};

export const combinePermissionChecks = (checks: Array<[string, string[]]>) => {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      for (const [moduleKey, permissions] of checks) {
        const checkMiddleware = checkPermissions(moduleKey, permissions);
        await new Promise<void>((resolve, reject) => {
          checkMiddleware(req, res, (error?: any) => {
            if (error) reject(error);
            resolve();
          });
        });
      }
      next();
    } catch (error) {
      console.error("Combined permission check error:", error);
      if (error instanceof Error) {
        return generalResponse(res, null, error.message, "error", 403);
      }
      return generalResponse(
        res,
        null,
        "Permission check failed",
        "error",
        403
      );
    }
  };
};
