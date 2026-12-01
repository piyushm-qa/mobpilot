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

  it("refuses to start with a TRUSTED_PROXIES entry that is not an address", () => {
    expect(() => appWithLimit("2", { TRUSTED_PROXIES: "loopback, *" })).toThrow(/TRUSTED_PROXIES: "\*"/);
  });
});
