// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { refreshSession, resetRefreshStore } from "@/lib/server/refresh";
import { API, apiServer, calls, fail, http, ok } from "../helpers/api-mock";

beforeAll(() => apiServer.listen({ onUnhandledFrame: "error" }));
afterEach(() => apiServer.resetHandlers());
afterAll(() => apiServer.close());
beforeEach(() => {
  calls.length = 0;
  resetRefreshStore();
});

const forward = { ip: "203.0.113.7", userAgent: "vitest" };
const OLD = "old-refresh-token-0000000000000000000000000";
let rotation = 0;

const rotating = () =>
  http.post(`${API}/api/auth/refresh-token`, async () => {
    rotation += 1;
    return ok({ access_token: `access-${rotation}`, token_type: "Bearer", expires_in: 900, refresh_token: `refresh-${rotation}` });
  });

describe("refreshSession: race-safe rotation", () => {
  it("presents the token on the body channel as the web_bff client", async () => {
    apiServer.use(rotating());
    const outcome = await refreshSession(OLD, forward);
    expect(outcome.kind).toBe("ok");
    expect(calls).toHaveLength(1);
    expect(calls[0].body).toEqual({ refresh_token: OLD, client: "web_bff" });
    expect(calls[0].headers.get("x-forwarded-for")).toBe("203.0.113.7");
  });

  it("parallel requests with the same old token share one rotation and get the same new tokens", async () => {
    apiServer.use(rotating());
    const outcomes = await Promise.all(Array.from({ length: 5 }, () => refreshSession(OLD, forward)));
    expect(calls).toHaveLength(1);
    const tokens = outcomes.map((o) => (o.kind === "ok" ? o.tokens.refreshToken : o.kind));
    expect(new Set(tokens).size).toBe(1);
  });

  it("a late request with the old token (an aborted navigation) gets the cached result, not a second use", async () => {
    apiServer.use(rotating());
    const first = await refreshSession(OLD, forward);
    const late = await refreshSession(OLD, forward);
    expect(calls).toHaveLength(1);
    expect(late).toEqual(first);
  });

  it("reports a 401 UNAUTHENTICATED as an ended session, and does not cache it", async () => {
    apiServer.use(http.post(`${API}/api/auth/refresh-token`, () => fail(401, "UNAUTHENTICATED")));
    expect((await refreshSession(OLD, forward)).kind).toBe("ended");
    expect((await refreshSession(OLD, forward)).kind).toBe("ended");
    expect(calls).toHaveLength(2);
  });

  it.each([
    [429, "RATE_LIMITED"],
    [503, "SERVICE_UNAVAILABLE"],
    [403, "ORIGIN_NOT_ALLOWED"],
  ])("never treats %s %s as the end of the session", async (status, code) => {
    apiServer.use(http.post(`${API}/api/auth/refresh-token`, () => fail(status, code)));
    expect(await refreshSession(OLD, forward)).toEqual({ kind: "unavailable", code });
  });

  it("a network error keeps the person signed in (unavailable, not ended)", async () => {
    apiServer.use(http.post(`${API}/api/auth/refresh-token`, () => Response.error()));
    expect(await refreshSession(OLD, forward)).toEqual({ kind: "unavailable", code: "NETWORK_ERROR" });
  });
});
