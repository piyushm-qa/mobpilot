import { NextFunction, Request, Response } from "express";
import generalResponse from "../helpers/generalResponse";
import { createRateLimiter } from "./rateLimit";

/**
 * Guards that run before multer buffers anything (.claude/docs/storage-and-uploads.md:307-317).
 * Route order: auth, permission, rate limit, these size checks, multer, validation, handler.
 */

/** Profile pictures are re-encoded down to at most 1024 px, so 10 MB is plenty for any phone photo. */
export const PROFILE_PICTURE_MAX_MB = 10;

/** Multipart framing and a few small fields on top of the file itself. */
const MULTIPART_OVERHEAD = 64 * 1024;

/**
 * Refuses an upload with no Content-Length, or one above the route's cap, before reading it.
 * multer's own fileSize limit still bounds the file itself.
 */
export const requireUploadSize = (maxFileBytes: number) => (req: Request, res: Response, next: NextFunction) => {
  const header = req.headers["content-length"];
  if (header === undefined) {
    return generalResponse(res, null, "Send the file with its size (Content-Length).", "error", 411, "LENGTH_REQUIRED");
  }
  const length = Number(header);
  if (!Number.isFinite(length) || length < 0) {
    return generalResponse(res, null, "The upload was rejected.", "error", 400, "INVALID_UPLOAD");
  }
  if (length > maxFileBytes + MULTIPART_OVERHEAD) {
    return generalResponse(res, null, "The file is too large.", "error", 413, "PAYLOAD_TOO_LARGE");
  }
  return next();
};

/** At most 30 profile-picture uploads per user per hour. */
export const profilePictureLimiter = () => createRateLimiter({ max: 30, windowMs: 60 * 60 * 1000, perUser: true });
