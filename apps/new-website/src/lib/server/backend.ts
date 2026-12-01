import "server-only";
import { serverEnv } from "./env";

/**
 * The one transport to the MobPilot API (apps/new_api).
 *
 * It owns:
 * - the base URL and the timeout;
 * - the forwarded client identity;
 * - the mapping of the API's envelope `{ meta: { message, success, status, code }, data }` into
 *   data or an ApiError (data-fetching-and-mutations.md:79-83).
 *
 * It reads no request state, so the proxy can use it too. Request-aware calls go through
 * api-client.ts.
 */

/** The visitor this server is acting for, sent to the API so its rate limits stay per visitor. */
export type ForwardedClient = { ip: string | null; userAgent: string | null };

export type BackendRequest = {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  body?: unknown;
  accessToken?: string;
  idempotencyKey?: string;
  forward: ForwardedClient;
  timeoutMs?: number;
};

export type BackendResponse<T> = { data: T; message: string; status: number };

/** Codes this site adds for failures that never reached the API. */
export const NETWORK_ERROR = "NETWORK_ERROR";
export const TIMEOUT = "TIMEOUT";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  /** First message per field, from `data.errors[{ field, message }]`. */
  readonly fieldErrors: Record<string, string>;
  readonly retryAfterSec?: number;

  constructor(init: { status: number; code: string; message: string; fieldErrors?: Record<string, string>; retryAfterSec?: number }) {
    super(init.message);
    this.name = "ApiError";
    this.status = init.status;
    this.code = init.code;
    this.fieldErrors = init.fieldErrors ?? {};
    this.retryAfterSec = init.retryAfterSec;
  }
}

const STATUS_CODES: Record<number, string> = {
  400: "BAD_REQUEST",
  401: "UNAUTHENTICATED",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  409: "CONFLICT",
  413: "PAYLOAD_TOO_LARGE",
  429: "RATE_LIMITED",
};

type Envelope = { meta?: { message?: unknown; code?: unknown }; data?: unknown };

function fieldErrorsFrom(data: unknown): Record<string, string> {
  const errors = (data as { errors?: unknown } | null)?.errors;
  if (!Array.isArray(errors)) return {};
  const out: Record<string, string> = {};
  for (const item of errors as Array<{ field?: unknown; message?: unknown }>) {
    const field = typeof item?.field === "string" ? item.field : "";
    const message = typeof item?.message === "string" ? item.message : "";
    if (field && message && !(field in out)) out[field] = message;
  }
  return out;
}

function retryAfterFrom(response: Response, data: unknown): number | undefined {
  const fromBody = Number((data as { retry_after?: unknown } | null)?.retry_after);
  if (Number.isFinite(fromBody) && fromBody > 0) return Math.ceil(fromBody);
  const fromHeader = Number(response.headers.get("retry-after"));
  return Number.isFinite(fromHeader) && fromHeader > 0 ? Math.ceil(fromHeader) : undefined;
}

export async function backendRequest<T>(path: string, request: BackendRequest): Promise<BackendResponse<T>> {
  const env = serverEnv();
  const method = request.method ?? "GET";
  const headers: Record<string, string> = { Accept: "application/json" };
  if (request.body !== undefined) headers["Content-Type"] = "application/json";
  if (request.accessToken) headers.Authorization = `Bearer ${request.accessToken}`;
  if (request.idempotencyKey) headers["Idempotency-Key"] = request.idempotencyKey;
  // Exactly one value, the visitor's address, never the incoming chain (auth-and-security.md:115-119).
  if (request.forward.ip) headers["X-Forwarded-For"] = request.forward.ip;
  if (request.forward.userAgent) headers["User-Agent"] = request.forward.userAgent.slice(0, 512);

  let response: Response;
  try {
    response = await fetch(`${env.BACKEND_URL}${path}`, {
      method,
      headers,
      body: request.body === undefined ? undefined : JSON.stringify(request.body),
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(request.timeoutMs ?? env.BACKEND_TIMEOUT_MS),
    });
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    console.error(`[backend] ${method} ${path} failed: ${timedOut ? "timeout" : "network error"}`);
    throw new ApiError({
      status: 503,
      code: timedOut ? TIMEOUT : NETWORK_ERROR,
      message: "We couldn't reach MobPilot. Check your connection and try again.",
    });
  }

  let envelope: Envelope = {};
  try {
    envelope = (await response.json()) as Envelope;
  } catch {
    // Not JSON (a proxy's error page, for example): handled as a failure below.
  }
  const message = typeof envelope.meta?.message === "string" ? envelope.meta.message : "";

  if (!response.ok) {
    const code = typeof envelope.meta?.code === "string" ? envelope.meta.code : (STATUS_CODES[response.status] ?? "INTERNAL_ERROR");
    // Status and code only: bodies can carry personal data.
    if (response.status >= 500) console.error(`[backend] ${method} ${path} -> ${response.status} ${code}`);
    throw new ApiError({
      status: response.status,
      code,
      message: message || "Something went wrong. Try again in a moment.",
      fieldErrors: fieldErrorsFrom(envelope.data),
      retryAfterSec: retryAfterFrom(response, envelope.data),
    });
  }
  return { data: envelope.data as T, message, status: response.status };
}
