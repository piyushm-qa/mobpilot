import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";

/**
 * Every answer leaves through this envelope, as before the move:
 *   { meta: { message, success, status, code? }, data }
 * `code` is a stable UPPER_SNAKE value that clients branch on. Codes are added, never renamed.
 */
export const reply = (
  c: Context,
  data: unknown,
  message: string,
  kind: "success" | "error",
  status = 200,
  code?: string,
) =>
  c.json(
    { meta: { message, success: kind === "success", status, ...(code ? { code } : {}) }, data: data ?? null },
    status as ContentfulStatusCode,
  );

/** An error a service throws on purpose: its status, code and message reach the client. */
export class AppError extends Error {
  constructor(
    message: string,
    public code?: string,
    public status = 400,
    public data?: unknown,
    public retryAfterSec?: number,
  ) {
    super(message);
  }
}

export const createError = (message: string, code?: string, status?: number, data?: unknown) =>
  new AppError(message, code, status ?? 400, data);

const DEFAULT_CODES: Record<number, string> = {
  400: "BAD_REQUEST",
  401: "UNAUTHENTICATED",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  409: "CONFLICT",
  413: "PAYLOAD_TOO_LARGE",
  429: "RATE_LIMITED",
};

/** Postgres and connection errors that mean "the database is out of reach for a moment". */
const DB_UNAVAILABLE = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "ENOTFOUND",
  "CONNECT_TIMEOUT",
  "CONNECTION_CLOSED",
  "CONNECTION_ENDED",
  "CONNECTION_DESTROYED",
  "08000",
  "08001",
  "08003",
  "08006",
  "53300",
  "57P01",
  "57P03",
]);

export interface MappedError {
  status: number;
  code: string;
  message: string;
  data: unknown;
  retryAfterSec?: number;
}

/** Maps any thrown error to a status, code and client-safe message. A 5xx never carries internals. */
// deno-lint-ignore no-explicit-any
export const classifyError = (error: any): MappedError => {
  if (error instanceof AppError && error.status >= 400 && error.status < 500) {
    return {
      status: error.status,
      code: error.code || DEFAULT_CODES[error.status] || "BAD_REQUEST",
      message: error.message || "The request could not be completed.",
      data: error.data ?? null,
      retryAfterSec: error.retryAfterSec,
    };
  }
  if (error instanceof AppError && error.status === 503) {
    return {
      status: 503,
      code: error.code || "SERVICE_UNAVAILABLE",
      message: error.message || "The service is temporarily unavailable. Try again shortly.",
      data: null,
      retryAfterSec: error.retryAfterSec ?? 5,
    };
  }
  if (error?.code === "23505") {
    return { status: 409, code: "CONFLICT", message: "This conflicts with an existing record.", data: null };
  }
  if (DB_UNAVAILABLE.has(String(error?.code ?? ""))) {
    return {
      status: 503,
      code: "SERVICE_UNAVAILABLE",
      message: "The service is temporarily unavailable. Try again shortly.",
      data: null,
      retryAfterSec: 5,
    };
  }
  return {
    status: 500,
    code: "INTERNAL_ERROR",
    message: "Something went wrong. Quote the request id if you contact support.",
    data: null,
  };
};

/** Answers with the error's envelope, a Retry-After header for 429 and 503, and no internals on a 5xx. */
// deno-lint-ignore no-explicit-any
export const fail = (c: Context, error: any) => {
  const mapped = classifyError(error);
  if (mapped.status >= 500) {
    console.error(`[${c.get("requestId") ?? "-"}] request failed:`, error?.stack || error);
  }
  if (mapped.retryAfterSec !== undefined) c.header("Retry-After", String(mapped.retryAfterSec));
  return reply(c, mapped.data, mapped.message, "error", mapped.status, mapped.code);
};
