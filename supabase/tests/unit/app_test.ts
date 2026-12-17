/**
 * The app's own gates, without a database: CORS, the security headers, the settings check, the
 * website-only gate (PROXY_SECRET) and the clean-up route's secret. Every request here stops before
 * any query, so `env` is changed in place and nothing is served.
 *
 * Locally, the gateway in front of Edge Functions answers every preflight with "*" before the
 * function sees it, so the end-to-end suite (supabase/tests/api) can't check CORS; it is checked here.
 *
 * Run: npm run test:unit  (from the repository root)
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { createApp } from "../../functions/api/app.ts";
import { env } from "../../functions/api/lib/env.ts";
import { clientIp, ipKeyGenerator } from "../../functions/api/lib/ip.ts";

const SITE = "https://mobpilot-website.vercel.app";
const PROXY = "p".repeat(40);

const ready = () => {
  Object.assign(env, {
    ENVIRONMENT: "test",
    ALLOWED_ORIGINS: [SITE, "http://localhost:5500"],
    JWT_SECRET: "j".repeat(40),
    DB_URL: "postgres://unit:unit@127.0.0.1:1/unit",
    SUPABASE_URL: "http://127.0.0.1:1",
    SERVICE_ROLE_KEY: "service-role",
    PROXY_SECRET: PROXY,
    CRON_SECRET: "",
  });
};

const app = createApp();
const call = (path: string, init: RequestInit & { headers?: Record<string, string> } = {}) => app.request(`/api${path}`, init);
const body = async (res: Response) => (await res.json()) as { meta: { status: number; success: boolean; code?: string; message: string }; data: unknown };

Deno.test("CORS: an allowed origin is named back, with credentials", async () => {
  ready();
  const res = await call("/health", { headers: { Origin: SITE } });
  assertEquals(res.status, 200);
  assertEquals(res.headers.get("access-control-allow-origin"), SITE);
  assertEquals(res.headers.get("access-control-allow-credentials"), "true");
  assertEquals(res.headers.get("access-control-expose-headers"), "X-Request-Id,Retry-After,Location");
  await res.body?.cancel();
});

Deno.test("CORS: the preflight of an allowed origin lists the methods and headers", async () => {
  ready();
  const res = await call("/auth/signin", {
    method: "OPTIONS",
    headers: { Origin: SITE, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type" },
  });
  assertEquals(res.status, 204);
  assertEquals(res.headers.get("access-control-allow-origin"), SITE);
  assertEquals(res.headers.get("access-control-allow-credentials"), "true");
  assertEquals(res.headers.get("access-control-allow-methods"), "GET,POST,PUT,PATCH,DELETE");
  assertEquals(res.headers.get("access-control-allow-headers"), "Content-Type,Authorization,Idempotency-Key");
  assertEquals(res.headers.get("access-control-max-age"), "600");
});

Deno.test("CORS: another origin gets no allow-origin header, on the preflight and the request", async () => {
  ready();
  for (const origin of ["https://evil.example", `${SITE}.evil.example`, "null", SITE.replace("https", "http")]) {
    const pre = await call("/auth/signin", { method: "OPTIONS", headers: { Origin: origin, "Access-Control-Request-Method": "POST" } });
    assertEquals(pre.headers.get("access-control-allow-origin"), null, `preflight from ${origin}`);
    await pre.body?.cancel();
    const res = await call("/health", { headers: { Origin: origin } });
    assertEquals(res.headers.get("access-control-allow-origin"), null, `request from ${origin}`);
    assertFalse(res.headers.get("access-control-allow-credentials") === "true" && res.headers.has("access-control-allow-origin"));
    await res.body?.cancel();
  }
});

Deno.test("every answer carries the request id and the security headers, and is never cached", async () => {
  ready();
  const res = await call("/health");
  assert(/^[0-9a-f-]{36}$/.test(res.headers.get("x-request-id") ?? ""));
  assertEquals(res.headers.get("cache-control"), "no-store");
  assertEquals(res.headers.get("x-content-type-options"), "nosniff");
  assertEquals(res.headers.get("referrer-policy"), "no-referrer");
  assertEquals(res.headers.get("x-frame-options"), "DENY");
  const b = await body(res);
  assertEquals(b.meta, { message: "API is healthy", success: true, status: 200 });
  assertEquals((b.data as { environment: string }).environment, "test");
});

Deno.test("missing settings: every route answers 503 and the answer names no setting or value", async () => {
  ready();
  env.JWT_SECRET = "short";
  try {
    const res = await call("/health");
    assertEquals(res.status, 503);
    assertEquals(res.headers.get("retry-after"), "60");
    const text = await res.text();
    assert(text.includes("SERVICE_UNAVAILABLE"));
    assertFalse(text.includes("JWT_SECRET"));
    assertFalse(text.includes("short"));
  } finally {
    ready();
  }
});

Deno.test("the website-only gate: a direct call gets the plain 404, a forged secret too", async () => {
  ready();
  const forged: Array<Record<string, string>> = [{}, { "x-mobpilot-proxy": "wrong" }, { "x-mobpilot-proxy": `${PROXY}x` }, { "x-mobpilot-proxy": "" }];
  for (const headers of forged) {
    const res = await call("/user/self", { headers: { ...headers, "x-vercel-forwarded-for": "203.0.113.9" } });
    assertEquals(res.status, 404);
    assertEquals((await body(res)).meta.code, "NOT_FOUND");
  }
});

Deno.test("the website-only gate: with the secret, the request reaches the route", async () => {
  ready();
  const res = await call("/user/self", { headers: { "x-mobpilot-proxy": PROXY } });
  // No access token: the member check answers, so the gate let it through.
  assertEquals(res.status, 401);
  assertEquals((await body(res)).meta.code, "UNAUTHENTICATED");
});

Deno.test("the website-only gate: the health check and the clean-up stay reachable; an unknown path is the same 404", async () => {
  ready();
  assertEquals((await call("/health")).status, 200);
  const cleanup = await call("/internal/cleanup");
  assertEquals(cleanup.status, 404);
  await cleanup.body?.cancel();
  const unknown = await call("/no-such-route", { headers: { "x-mobpilot-proxy": PROXY } });
  assertEquals(unknown.status, 404);
  assertEquals((await body(unknown)).meta.code, "NOT_FOUND");
});

Deno.test("the website-only gate is off when PROXY_SECRET is empty (local runs)", async () => {
  ready();
  env.PROXY_SECRET = "";
  try {
    const res = await call("/user/self");
    assertEquals(res.status, 401);
    await res.body?.cancel();
  } finally {
    ready();
  }
});

Deno.test("clean-up: 404 without CRON_SECRET, 401 with a wrong or missing bearer", async () => {
  ready();
  const off = await call("/internal/cleanup", { headers: { Authorization: "Bearer anything" } });
  assertEquals(off.status, 404);
  assertEquals((await body(off)).meta.code, "NOT_FOUND");

  env.CRON_SECRET = "c".repeat(32);
  try {
    // (A trailing space is trimmed off every header value before the function sees it.)
    for (const authorization of [undefined, "", "Bearer wrong", `bearer ${env.CRON_SECRET}`, `Bearer  ${env.CRON_SECRET}`, `Bearer ${env.CRON_SECRET}x`, env.CRON_SECRET]) {
      const res = await call("/internal/cleanup", { headers: authorization === undefined ? {} : { Authorization: authorization } });
      assertEquals(res.status, 401, `authorization ${JSON.stringify(authorization)}`);
      assertEquals((await body(res)).meta.code, "UNAUTHENTICATED");
    }
  } finally {
    ready();
  }
});

Deno.test("clientIp: Vercel's visitor address is trusted only with the shared secret", () => {
  ready();
  const from = (headers: Record<string, string>) => clientIp((name) => headers[name]);
  assertEquals(from({ "x-mobpilot-proxy": PROXY, "x-vercel-forwarded-for": "203.0.113.9", "cf-connecting-ip": "198.51.100.1" }), "203.0.113.9");
  assertEquals(from({ "x-mobpilot-proxy": "wrong", "x-vercel-forwarded-for": "203.0.113.9", "cf-connecting-ip": "198.51.100.1" }), "198.51.100.1");
  assertEquals(from({ "x-vercel-forwarded-for": "203.0.113.9", "x-forwarded-for": "10.0.0.1, 192.0.2.7" }), "192.0.2.7");
  // With the secret but a junk address, the edge's address counts.
  assertEquals(from({ "x-mobpilot-proxy": PROXY, "x-vercel-forwarded-for": "not-an-ip", "cf-connecting-ip": "198.51.100.1" }), "198.51.100.1");
  assertEquals(from({ "x-mobpilot-proxy": PROXY, "x-vercel-forwarded-for": "::ffff:203.0.113.9" }), "203.0.113.9");
  // Should Vercel append to a value the visitor sent, the entry Vercel added (the last) counts.
  assertEquals(from({ "x-mobpilot-proxy": PROXY, "x-vercel-forwarded-for": "6.6.6.6, 203.0.113.9" }), "203.0.113.9");
  // The header that an earlier design used is ignored, with or without the secret.
  assertEquals(from({ "x-mobpilot-proxy": PROXY, "x-mobpilot-client-ip": "6.6.6.6", "cf-connecting-ip": "198.51.100.1" }), "198.51.100.1");
  assertEquals(from({ "x-forwarded-for": "garbage" }), "unknown");
  assertEquals(from({}), "unknown");
});

Deno.test("ipKeyGenerator: IPv6 counts per /56, IPv4 on its own", () => {
  assertEquals(ipKeyGenerator("203.0.113.9"), "203.0.113.9");
  assertEquals(ipKeyGenerator("2001:db8:abcd:12ff::1"), "2001:0db8:abcd:1200::/56");
  assertEquals(ipKeyGenerator("2001:db8:abcd:1234:5678::9"), ipKeyGenerator("2001:db8:abcd:12aa::1"));
  assertEquals(ipKeyGenerator("unknown"), "unknown");
});
