import { Response } from "express";

/**
 * Every response leaves through this envelope:
 *   { meta: { message, success, status, code? }, data }
 * `code` is a stable UPPER_SNAKE value that clients branch on. Codes are added, never renamed.
 */
const generalResponse = (
  response: any,
  data: any = null,
  message = "",
  response_type: "success" | "error",
  statusCode = 200,
  code?: string
) => {
  response.status(statusCode).send({
    meta: {
      message: message,
      success: response_type === "success" ? true : false,
      status: statusCode,
      ...(code ? { code } : {}),
    },
    data: data,
  });
};

/** Fixed code per status, for errors that carry none (.claude/docs/api-limits-and-errors.md:82-89). */
const DEFAULT_CODES: Record<number, string> = {
  400: "BAD_REQUEST",
  401: "UNAUTHENTICATED",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  409: "CONFLICT",
  413: "PAYLOAD_TOO_LARGE",
  429: "RATE_LIMITED",
};

const DB_UNAVAILABLE = new Set([
  "SequelizeConnectionError",
  "SequelizeConnectionRefusedError",
  "SequelizeConnectionAcquireTimeoutError",
  "SequelizeConnectionTimedOutError",
  "SequelizeHostNotFoundError",
  "SequelizeHostNotReachableError",
  "SequelizeAccessDeniedError",
  "SequelizeInvalidConnectionError",
]);

export interface MappedError {
  status: number;
  code: string;
  message: string;
  data: unknown;
  retryAfterSec?: number;
}

/**
 * Maps any thrown error to a status, code and client-safe message. A 5xx never carries the
 * original message, which can hold internals (.claude/docs/api-limits-and-errors.md:71).
 */
export const classifyError = (error: any): MappedError => {
  if (error?.type === "entity.parse.failed") {
    return { status: 400, code: "MALFORMED_BODY", message: "The request body is not valid JSON.", data: null };
  }
  if (error?.type === "entity.too.large") {
    return { status: 413, code: "PAYLOAD_TOO_LARGE", message: "The request body is too large.", data: null };
  }
  if (typeof error?.type === "string" && /^(charset|encoding)\.unsupported$|^request\.aborted$|^stream\.encoding\.set$/.test(error.type)) {
    return { status: 400, code: "MALFORMED_BODY", message: "The request could not be read.", data: null };
  }
  if (error?.name === "MulterError") {
    // .claude/docs/api-limits-and-errors.md:58-59: a file over the limit is a 413, anything else a 400.
    if (error.code === "LIMIT_FILE_SIZE") {
      return { status: 413, code: "PAYLOAD_TOO_LARGE", message: "The file is too large.", data: null };
    }
    return { status: 400, code: "INVALID_UPLOAD", message: "The upload was rejected.", data: null };
  }
  if (error?.name === "SequelizeUniqueConstraintError") {
    return { status: 409, code: "CONFLICT", message: "This conflicts with an existing record.", data: null };
  }
  if (DB_UNAVAILABLE.has(error?.name)) {
    return {
      status: 503,
      code: "SERVICE_UNAVAILABLE",
      message: "The service is temporarily unavailable. Try again shortly.",
      data: null,
      retryAfterSec: 5,
    };
  }
  const status = Number(error?.statusCode);
  if (status >= 400 && status < 500) {
    return {
      status,
      code: error?.code || DEFAULT_CODES[status] || "BAD_REQUEST",
      message: error?.message || "The request could not be completed.",
      data: error?.data ?? null,
      retryAfterSec: error?.retryAfterSec,
    };
  }
  if (status === 503) {
    return {
      status: 503,
      code: error?.code || "SERVICE_UNAVAILABLE",
      message: "The service is temporarily unavailable. Try again shortly.",
      data: null,
      retryAfterSec: error?.retryAfterSec ?? 5,
    };
  }
  return {
    status: 500,
    code: "INTERNAL_ERROR",
    message: "Something went wrong. Quote the request id if you contact support.",
    data: null,
  };
};

/**
 * Controllers exit through here: turns an error thrown by a service (see createError) into the
 * envelope with its stable code, a Retry-After header for 429/503, and no internals on a 5xx.
 */
export const fail = (res: Response, error: any) => {
  const mapped = classifyError(error);
  if (mapped.status >= 500) {
    const requestId = res.getHeader("X-Request-Id") ?? "-";
    console.error(`[${requestId}] request failed:`, error?.stack || error);
  }
  if (mapped.retryAfterSec !== undefined) res.setHeader("Retry-After", String(mapped.retryAfterSec));
  return generalResponse(res, mapped.data, mapped.message, "error", mapped.status, mapped.code);
};

export default generalResponse;
