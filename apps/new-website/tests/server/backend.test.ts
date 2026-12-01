// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ApiError, backendRequest } from "@/lib/server/backend";
import { API, apiServer, calls, fail, http, HttpResponse, ok } from "../helpers/api-mock";

beforeAll(() => apiServer.listen({ onUnhandledFrame: "error" }));
afterEach(() => apiServer.resetHandlers());
afterAll(() => apiServer.close());
beforeEach(() => {
  calls.length = 0;
});

const forward = { ip: "203.0.113.7", userAgent: "Mozilla/5.0 test" };

describe("backendRequest: the one transport to the API", () => {
  it("returns data from the envelope and forwards exactly one visitor IP and the User-Agent", async () => {
    apiServer.use(http.get(`${API}/api/user/self`, () => ok({ uuid: "u1" })));
    const { data, status } = await backendRequest<{ uuid: string }>("/api/user/self", { accessToken: "tok", forward });
    expect(data).toEqual({ uuid: "u1" });
    expect(status).toBe(200);
    const sent = calls[0].headers;
    expect(sent.get("authorization")).toBe("Bearer tok");
    expect(sent.get("x-forwarded-for")).toBe("203.0.113.7");
    expect(sent.get("user-agent")).toBe("Mozilla/5.0 test");
    // The browser's own cookies and Origin are never passed on.
    expect(sent.get("cookie")).toBeNull();
    expect(sent.get("origin")).toBeNull();
  });

  it("sends no Authorization or X-Forwarded-For when there is none to send", async () => {
    apiServer.use(http.post(`${API}/api/auth/signup`, () => ok({ status: "accepted" }, 202)));
    await backendRequest("/api/auth/signup", { method: "POST", body: { a: 1 }, forward: { ip: null, userAgent: null } });
    expect(calls[0].headers.get("authorization")).toBeNull();
    expect(calls[0].headers.get("x-forwarded-for")).toBeNull();
    expect(calls[0].headers.get("content-type")).toBe("application/json");
    expect(calls[0].body).toEqual({ a: 1 });
  });

  it("sends the Idempotency-Key header when given one", async () => {
    apiServer.use(http.post(`${API}/api/organizations/create`, () => ok({ organization: {} }, 202)));
    await backendRequest("/api/organizations/create", { method: "POST", body: {}, idempotencyKey: "key-1", forward });
    expect(calls[0].headers.get("idempotency-key")).toBe("key-1");
  });

  it("maps the error envelope to an ApiError keyed on meta.code, with field errors and Retry-After", async () => {
    apiServer.use(
      http.post(`${API}/api/auth/signup`, () =>
        fail(400, "VALIDATION_FAILED", "Check the highlighted fields.", { errors: [{ field: "email", message: "Enter a valid email address" }, { field: "email", message: "second" }] })
      ),
      http.post(`${API}/api/auth/signin`, () => fail(429, "RATE_LIMITED", "Too many requests", { retry_after: 120 }, { "Retry-After": "120" }))
    );
    const validation = await backendRequest("/api/auth/signup", { method: "POST", body: {}, forward }).catch((e) => e);
    expect(validation).toBeInstanceOf(ApiError);
    expect(validation).toMatchObject({ status: 400, code: "VALIDATION_FAILED", fieldErrors: { email: "Enter a valid email address" } });
    const limited = await backendRequest("/api/auth/signin", { method: "POST", body: {}, forward }).catch((e) => e);
    expect(limited).toMatchObject({ status: 429, code: "RATE_LIMITED", retryAfterSec: 120 });
  });

  it("names a failure without a JSON body by its status", async () => {
    apiServer.use(http.get(`${API}/api/user/self`, () => new HttpResponse("<html>Bad gateway</html>", { status: 502 })));
    await expect(backendRequest("/api/user/self", { forward })).rejects.toMatchObject({ status: 502, code: "INTERNAL_ERROR" });
  });

  it("turns a network failure into a 503 NETWORK_ERROR with a message fit for people", async () => {
    apiServer.use(http.get(`${API}/api/user/self`, () => HttpResponse.error()));
    await expect(backendRequest("/api/user/self", { forward })).rejects.toMatchObject({
      status: 503,
      code: "NETWORK_ERROR",
      message: "We couldn't reach MobPilot. Check your connection and try again.",
    });
  });

  it("gives up after the timeout with TIMEOUT", async () => {
    apiServer.use(http.get(`${API}/api/user/self`, () => new Promise<Response>(() => undefined)));
    await expect(backendRequest("/api/user/self", { forward, timeoutMs: 50 })).rejects.toMatchObject({ code: "TIMEOUT" });
  });
});
