import { NextFunction, Request, Response } from "express";
import passport from "passport";
import generalResponse from "../helpers/generalResponse";
import { RequestUserType } from "../types/users";

export const authMiddleware = (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  passport.authenticate(
    "jwt",
    { session: false },
    async (err: any, user: RequestUserType | undefined, info: any) => {
      try {
        // A user that no longer exists answers like any other bad token (one 401 code for all);
        // database failures go to the app error handler (503/500).
        if (err) {
          if (err.statusCode && err.statusCode < 500) {
            return generalResponse(res, null, "Sign in to continue.", "error", 401, "UNAUTHENTICATED");
          }
          return next(err);
        }

        if (!user) {
          return generalResponse(res, null, "Sign in to continue.", "error", 401, "UNAUTHENTICATED");
        }

        if (user.is_suspended === true) {
          return generalResponse(
            res,
            null,
            "Your account is suspended. Please contact support.",
            "error",
            403,
            "ACCOUNT_SUSPENDED"
          );
        }

        // Check user status
        if (user.is_active === false) {
          return generalResponse(
            res,
            null,
            "Your account is not active. Please contact support.",
            "error",
            403,
            "ACCOUNT_DELETED"
          );
        }

        // Check role status
        if (!user.roles || user.roles?.[0]?.is_active !== true) {
          return generalResponse(
            res,
            null,
            "Your role is not active. Please contact administrator.",
            "error",
            403,
            "FORBIDDEN"
          );
        }

        // Update user object with fresh role data
        req.user = user;
        return next();
      } catch (error) {
        console.error("Auth middleware error:", error);

        return next(error);
      }
    }
  )(req, res, next);
};
