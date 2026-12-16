import { NextFunction, Request, Response } from "express";
import { isIP } from "net";
import generalResponse from "../helpers/generalResponse";
import envs from "../utils/envConfig";

/**
 * "This PC only" for the admin panel, the admin API and admin sign-in, while the office server
 * has no HTTPS (ADMIN_LOOPBACK_ONLY, on by default). A request counts as local only when:
 * - the TCP connection comes from a loopback address, and
 * - req.ip (after `trust proxy`) is loopback too, so a proxy cannot forward a remote client, and
 * - the Host header names localhost or a loopback address, which stops DNS rebinding (a web page
 *   elsewhere pointing its own name at 127.0.0.1 to reach the panel from the admin's browser).
 * Anything else gets the same 404 as an unknown route, so other PCs do not learn the panel exists.
 */

const isLoopback = (address: string | undefined | null): boolean => {
  if (!address) return false;
  const ip = address.startsWith("::ffff:") && isIP(address.slice(7)) === 4 ? address.slice(7) : address;
  if (isIP(ip) === 4) return ip.startsWith("127.");
  return ip === "::1";
};

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

const hostName = (host: string | undefined): string => {
  if (!host) return "";
  const value = host.trim().toLowerCase();
  if (value.startsWith("[")) return value.slice(0, value.indexOf("]") + 1);
  return value.split(":")[0];
};

export const isLocalRequest = (req: Request): boolean => {
  if (!envs.ADMIN_LOOPBACK_ONLY) return true;
  return isLoopback(req.socket?.remoteAddress) && isLoopback(req.ip) && LOCAL_HOSTS.has(hostName(req.headers.host));
};

/** API routes: the standard 404 envelope. */
export const localOnly = (req: Request, res: Response, next: NextFunction) => {
  if (isLocalRequest(req)) return next();
  return generalResponse(res, null, "Not found", "error", 404, "NOT_FOUND");
};
