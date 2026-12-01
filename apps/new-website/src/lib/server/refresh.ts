import "server-only";
import { createHash } from "node:crypto";
import { ApiError, backendRequest, type ForwardedClient } from "./backend";
import type { SessionTokens } from "./session";

/**
 * Refreshing the API session, safe against races.
 *
 * The API rotates the refresh token on every use. If it sees a used token again within 5 s, it
 * answers 401 without ending the session; after that, it treats the reuse as theft and revokes the
 * session. A browser can present the same old token more than once:
 * - two tabs;
 * - a page and its polling request;
 * - a navigation aborted after this server refreshed but before the browser stored the new cookies.
 *
 * So the *result* of a refresh is kept for 60 s, keyed by a hash of the old token. Every request
 * still carrying that token gets the same new tokens, and the API sees each token once. Concurrent
 * callers share one in-flight call.
 *
 * The store lives on globalThis so the proxy, Route Handlers and Server Actions share it in one
 * Node.js process. Several instances need a shared store (Redis) instead; see the README.
 */
export type RefreshOutcome =
  | { kind: "ok"; tokens: SessionTokens }
  /** The API ended the session (401 UNAUTHENTICATED): sign in again. */
  | { kind: "ended" }
  /** Could not tell (network, timeout, 429, 5xx, configuration): keep the session, do not sign out. */
  | { kind: "unavailable"; code: string };

const RESULT_TTL_MS = 60_000;

type Store = {
  inflight: Map<string, Promise<RefreshOutcome>>;
  results: Map<string, { expiresAt: number; outcome: RefreshOutcome }>;
};

declare global {
  var __mobpilotRefreshStore: Store | undefined;
}

function store(): Store {
  globalThis.__mobpilotRefreshStore ??= { inflight: new Map(), results: new Map() };
  return globalThis.__mobpilotRefreshStore;
}

const keyOf = (refreshToken: string) => createHash("sha256").update(refreshToken).digest("base64url");

type RefreshData = { access_token: string; expires_in: number; refresh_token: string };

async function callRefresh(refreshToken: string, forward: ForwardedClient): Promise<RefreshOutcome> {
  try {
    const { data } = await backendRequest<RefreshData>("/api/auth/refresh-token", {
      method: "POST",
      body: { refresh_token: refreshToken, client: "web_bff" },
      forward,
    });
    if (!data?.access_token || !data.refresh_token) return { kind: "unavailable", code: "BAD_RESPONSE" };
    return {
      kind: "ok",
      tokens: { accessToken: data.access_token, accessExpiresInSec: Number(data.expires_in) || 900, refreshToken: data.refresh_token },
    };
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.status === 401 && error.code === "UNAUTHENTICATED") return { kind: "ended" };
      if (error.status === 403) console.error(`[session] refresh refused (${error.code}): check the API configuration`);
      return { kind: "unavailable", code: error.code };
    }
    throw error;
  }
}

export async function refreshSession(refreshToken: string, forward: ForwardedClient): Promise<RefreshOutcome> {
  const s = store();
  const now = Date.now();
  for (const [key, entry] of s.results) if (entry.expiresAt <= now) s.results.delete(key);

  const key = keyOf(refreshToken);
  const done = s.results.get(key);
  if (done) return done.outcome;
  const pending = s.inflight.get(key);
  if (pending) return pending;

  const task = callRefresh(refreshToken, forward)
    .then((outcome) => {
      if (outcome.kind === "ok") s.results.set(key, { expiresAt: Date.now() + RESULT_TTL_MS, outcome });
      return outcome;
    })
    .finally(() => s.inflight.delete(key));
  s.inflight.set(key, task);
  return task;
}

/** Test hook: forget every cached refresh. */
export function resetRefreshStore(): void {
  globalThis.__mobpilotRefreshStore = undefined;
}
