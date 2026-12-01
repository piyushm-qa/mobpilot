import "server-only";
import { headers } from "next/headers";
import { ApiError, backendRequest, type BackendResponse, type ForwardedClient } from "./backend";
import { clientIpFrom } from "./client-ip";
import { serverEnv } from "./env";
import { readSessionCookies } from "./session";

/**
 * API calls made while serving a request (Server Components, Server Actions, Route Handlers).
 * They forward the visitor's IP and User-Agent and, for `auth` calls, the session's access token.
 * Only the session cookie is used, never the incoming headers as a whole (auth-and-security.md:115-119).
 */
export async function forwardedClient(): Promise<ForwardedClient> {
  const incoming = await headers();
  return {
    ip: clientIpFrom(incoming.get("x-forwarded-for"), serverEnv().WEBSITE_TRUST_PROXY_HOPS),
    userAgent: incoming.get("user-agent"),
  };
}

export type CallOptions = {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  body?: unknown;
  /** Send the session's access token. Without one, the call fails as 401 UNAUTHENTICATED. */
  auth?: boolean;
  idempotencyKey?: string;
  timeoutMs?: number;
};

export async function callApi<T>(path: string, options: CallOptions = {}): Promise<BackendResponse<T>> {
  let accessToken: string | undefined;
  if (options.auth) {
    accessToken = (await readSessionCookies()).accessToken;
    if (!accessToken) {
      throw new ApiError({ status: 401, code: "UNAUTHENTICATED", message: "Your session has ended. Sign in again." });
    }
  }
  return backendRequest<T>(path, {
    method: options.method,
    body: options.body,
    accessToken,
    idempotencyKey: options.idempotencyKey,
    timeoutMs: options.timeoutMs,
    forward: await forwardedClient(),
  });
}

export const isUnauthenticated = (error: unknown): error is ApiError =>
  error instanceof ApiError && error.status === 401 && error.code === "UNAUTHENTICATED";
