import { NextFunction, Request, Response } from "express";
import generalResponse from "../helpers/generalResponse";
import envs, { allowedOrigins } from "../utils/envConfig";

/**
 * This server's own pages on this PC (the admin panel at http://localhost:<PORT>/admin). Only a
 * page this server itself serves can have one of these origins, and the admin cookie exists only
 * in a browser on this PC, so they need no entry in ALLOWED_ORIGINS.
 */
const ownOrigins = () => ["localhost", "127.0.0.1", "[::1]"].map((host) => `http://${host}:${envs.PORT}`);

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
  if (!origin || !(allowedOrigins.includes(origin) || ownOrigins().includes(origin))) {
    return generalResponse(res, null, "This origin is not allowed.", "error", 403, "ORIGIN_NOT_ALLOWED");
  }
  return next();
};
