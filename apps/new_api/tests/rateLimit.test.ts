import request from "supertest";

/** A fresh app whose auth routes allow `max` requests per window (its own limiter store). */
const appWithLimit = (max: string, env: Record<string, string> = {}) => {
  const saved = { ...process.env };
  Object.assign(process.env, env, { AUTH_RATE_LIMIT_MAX: max });
  let app: any;
  try {
    jest.isolateModules(() => {
      app = require("../src/app").createApp();
    });
  } finally {
    process.env = saved;
  }
  return app;
};

const forgotFrom = (app: any, ip: string, i: number) =>
  request(app).post("/api/auth/forgot-password").set("X-Forwarded-For", ip).send({ email: `proxy${i}@example.test` });

describe("auth rate limiting", () => {
  it("answers 429 RATE_LIMITED with Retry-After after the per-IP limit", async () => {
    const app = appWithLimit("3");
    const statuses: number[] = [];
    let last: any;
    for (let i = 0; i < 5; i++) {
      last = await request(app).post("/api/auth/forgot-password").send({ email: `nobody${i}@example.test` });
      statuses.push(last.status);
    }
    expect(statuses).toEqual([202, 202, 202, 429, 429]);
    expect(last.body.meta.code).toBe("RATE_LIMITED");
    expect(Number(last.headers["retry-after"])).toBeGreaterThan(0);
  });

  it("ignores a client-supplied X-Forwarded-For (TRUST_PROXY_HOPS=0), so spoofing it does not reset the limit", async () => {
    const app = appWithLimit("3");
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      const res = await request(app)
        .post("/api/auth/forgot-password")
        .set("X-Forwarded-For", `203.0.113.${i}`)
        .send({ email: `spoof${i}@example.test` });
      statuses.push(res.status);
    }
    expect(statuses.slice(3)).toEqual([429, 429]);
  });

  it("with TRUSTED_PROXIES=loopback, each visitor the website's server forwards gets its own counter", async () => {
    const app = appWithLimit("2", { TRUSTED_PROXIES: "loopback" });
    const a = [await forgotFrom(app, "198.51.100.7", 1), await forgotFrom(app, "198.51.100.7", 2), await forgotFrom(app, "198.51.100.7", 3)];
    expect(a.map((r) => r.status)).toEqual([202, 202, 429]);
    expect((await forgotFrom(app, "198.51.100.8", 4)).status).toBe(202);
  });

  it("a TRUSTED_PROXIES list that does not include the caller ignores its X-Forwarded-For", async () => {
    const app = appWithLimit("2", { TRUSTED_PROXIES: "10.0.0.0/8" });
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) statuses.push((await forgotFrom(app, `198.51.100.${20 + i}`, 10 + i)).status);
    expect(statuses).toEqual([202, 202, 429, 429]);
  });

  it("counts every office PC on its own: IPv4-mapped addresses are not grouped into one IPv6 block", async () => {
    const app = appWithLimit("2", { TRUSTED_PROXIES: "loopback" });
    const from = (ip: string, i: number) =>
      request(app).post("/api/auth/forgot-password").set("X-Forwarded-For", ip).send({ email: `mapped${i}@example.test` });
    const a = [await from("::ffff:192.168.1.20", 1), await from("::ffff:192.168.1.20", 2), await from("::ffff:192.168.1.20", 3)];
    expect(a.map((r) => r.status)).toEqual([202, 202, 429]);
    expect((await from("::ffff:192.168.1.21", 4)).status).toBe(202);
    expect((await from("192.168.1.22", 5)).status).toBe(202);
  });

  it("limits failed sign-ins per email across computers, and successful ones do not count", async () => {
    const app = appWithLimit("3", { TRUSTED_PROXIES: "loopback" });
    const signin = (ip: string, email: string) =>
      request(app).post("/api/auth/signin").set("X-Forwarded-For", ip).send({ email, password: "wrong password here" });
    const target = `target.${Date.now().toString(36)}@example.test`;
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) statuses.push((await signin(`198.51.100.${60 + i}`, target)).status);
    expect(statuses).toEqual([401, 401, 401, 429]);
    // Same case-insensitive address from yet another PC: still paused.
    expect((await signin("198.51.100.70", target.toUpperCase())).status).toBe(429);
    // Another person on the same PC is not affected.
    expect((await signin("198.51.100.63", `other.${Date.now().toString(36)}@example.test`)).status).toBe(401);
  });

  it("refuses to start with a TRUSTED_PROXIES entry that is not an address", () => {
    expect(() => appWithLimit("2", { TRUSTED_PROXIES: "loopback, *" })).toThrow(/TRUSTED_PROXIES: "\*"/);
  });
});
