import fs from "fs";
import os from "os";
import path from "path";
import request from "supertest";
import { PANEL_CSP } from "../src/utils/adminPanel";
import envs from "../src/utils/envConfig";
import { expectEnvelope, makeApp } from "./helpers/api";
import { adminCookie, makeAdmin } from "./helpers/admin";

/**
 * The API serves the admin panel build (apps/admin/dist) from src/utils/adminPanel.ts. A small
 * fixture build stands in for it, so the test does not depend on running `npm run build:admin`.
 */

const OFFICE_HOST = "192.168.1.20:8790";
let dir: string;
let previous: string | undefined;
let app: ReturnType<typeof makeApp>;

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "mobpilot-panel-"));
  fs.mkdirSync(path.join(dir, "assets"));
  fs.writeFileSync(path.join(dir, "index.html"), "<!doctype html><title>panel</title>");
  fs.writeFileSync(path.join(dir, "public.html"), "<!doctype html><title>public</title>");
  fs.writeFileSync(path.join(dir, "favicon.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>");
  fs.writeFileSync(path.join(dir, "assets", "index-abc123.js"), "console.log('panel')");
  previous = process.env.ADMIN_PANEL_DIR;
  process.env.ADMIN_PANEL_DIR = dir;
  app = makeApp();
});

afterAll(() => {
  if (previous === undefined) delete process.env.ADMIN_PANEL_DIR;
  else process.env.ADMIN_PANEL_DIR = previous;
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("serving the admin panel", () => {
  it("serves the panel on this PC, for every panel path, with the strict policy and no caching", async () => {
    for (const p of ["/admin", "/admin/", "/admin/users", "/admin/updates/new"]) {
      const res = await request(app).get(p);
      expect(res.status).toBe(200);
      expect(res.headers["content-type"]).toMatch(/text\/html/);
      expect(res.text).toContain("<title>panel</title>");
      expect(res.headers["content-security-policy"]).toBe(PANEL_CSP);
      expect(res.headers["cache-control"]).toBe("no-store");
    }
  });

  it("answers the plain 404 to a request that names another host (another PC, or DNS rebinding)", async () => {
    for (const host of [OFFICE_HOST, "evil.example", "localhost.evil.example"]) {
      const res = await request(app).get("/admin/users").set("Host", host);
      expectEnvelope(res, 404, "NOT_FOUND");
      expect(res.text).not.toContain("panel");
    }
  });

  it("serves the hashed bundles to any PC, cached for a year, and a missing bundle is a 404, not the page", async () => {
    const res = await request(app).get("/admin/assets/index-abc123.js").set("Host", OFFICE_HOST);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
    const missing = await request(app).get("/admin/assets/missing-000.js");
    expectEnvelope(missing, 404, "NOT_FOUND");
    expect(missing.text).not.toContain("<title>panel</title>");
    const escape = await request(app).get("/admin/assets/..%2Findex.html");
    expect(escape.status).not.toBe(200);
    expect(escape.text).not.toContain("<title>panel</title>");
  });

  it("serves the reset-password and download pages to any PC, with the same policy", async () => {
    for (const p of ["/reset-password", "/download"]) {
      const res = await request(app).get(p).set("Host", OFFICE_HOST);
      expect(res.status).toBe(200);
      expect(res.text).toContain("<title>public</title>");
      expect(res.headers["content-security-policy"]).toBe(PANEL_CSP);
      expect(res.headers["cache-control"]).toBe("no-store");
    }
  });

  it("keeps the queue dashboard path out of the panel", async () => {
    const res = await request(app).get("/admin/queues");
    expect(res.text).not.toContain("<title>panel</title>");
  });
});

describe("the panel's own origin", () => {
  it("may refresh and sign out with the admin cookie without being listed in ALLOWED_ORIGINS", async () => {
    const admin = await makeAdmin(app);
    const own = `http://localhost:${envs.PORT}`;
    const refreshed = await request(app)
      .post("/api/auth/refresh-token")
      .set("Origin", own)
      .set("Cookie", `mp_admin_rt=${admin.cookie}`)
      .send({ client: "admin_web" });
    expectEnvelope(refreshed, 200);
    const cookie = adminCookie(refreshed);
    expect(cookie).toBeTruthy();

    const out = await request(app)
      .post("/api/auth/logout")
      .set("Origin", `http://127.0.0.1:${envs.PORT}`)
      .set("Cookie", `mp_admin_rt=${cookie}`)
      .send({ client: "admin_web" });
    expect(out.status).toBe(200);
  });

  it("still refuses any other origin, another port on this PC included", async () => {
    const admin = await makeAdmin(app);
    for (const origin of [`http://localhost:${envs.PORT + 1}`, `http://${OFFICE_HOST}`, "https://evil.example", `https://localhost:${envs.PORT}`]) {
      const res = await request(app)
        .post("/api/auth/refresh-token")
        .set("Origin", origin)
        .set("Cookie", `mp_admin_rt=${admin.cookie}`)
        .send({ client: "admin_web" });
      expectEnvelope(res, 403, "ORIGIN_NOT_ALLOWED");
    }
  });
});
