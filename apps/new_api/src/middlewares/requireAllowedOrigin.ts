import { NextFunction, Request, Response } from "express";
import generalResponse from "../helpers/generalResponse";
import { allowedOrigins } from "../utils/envConfig";

/**
 * CSRF guard for the routes that read the refresh cookie (refresh-token, logout).
 *
 * Browsers always send Origin on a POST, and a cross-site page cannot fake it, so a cookie-channel
 * request must come from an allowed origin. Desktop clients send the refresh token in the body
 * instead and never use the cookie, so they are not affected. This replaces cloud-api's required
 * X-MobPilot-Client header: the rules forbid rejecting a request for a missing client header
 * (.claude/docs/multi-client.md:74), and a refresh cookie needs a pinned origin (:159).
 */
export const requireAllowedOriginForCookie = (req: Request, res: Response, next: NextFunction) => {
  const usesBody = typeof req.body?.refresh_token === "string" && req.body.refresh_token.length > 0;
  if (usesBody) return next();
  const origin = req.headers.origin;
  if (!origin || !allowedOrigins.includes(origin)) {
    return generalResponse(res, null, "This origin is not allowed.", "error", 403, "ORIGIN_NOT_ALLOWED");
  }
  return next();
};
