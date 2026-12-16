import request from "supertest";
import { randomUUID } from "crypto";
import swaggerSpec from "../src/utils/swagger";
import { AUTH } from "../src/utils/authConfig";
import { makeApp } from "./helpers/api";

const app = makeApp();
const spec: any = swaggerSpec;
const MEMBER_PREFIXES = ["/auth/", "/user/", "/organizations/"];
const HTTP_METHODS = new Set(["get", "post", "put", "patch", "delete"]);
/** The HTTP methods of a documented path (a path item may also hold shared `parameters`). */
const methodsOf = (item: object) => Object.keys(item).filter((k) => HTTP_METHODS.has(k));
/** The office setup: the desktop app's public routes and the admin panel's own routes. */
const OFFICE_PREFIXES = ["/app/", "/admin/me", "/admin/releases", "/admin/user-management/"];

/** Routes mounted on a router, as "METHOD /path" with the router's mount prefix. */
const mountedRoutes = (router: any, prefix: string): string[] =>
  router.stack
    .filter((layer: any) => layer.route)
    .flatMap((layer: any) =>
      Object.keys(layer.route.methods).map((m) => `${m.toUpperCase()} ${`${prefix}${layer.route.path}`.replace(/(.)\/$/, "$1")}`)
    );

describe("API docs match the routes", () => {
  it("every documented member path is mounted (an unauthenticated call never gets a route 404)", async () => {
    const documented = Object.entries(spec.paths).filter(([p]) => [...MEMBER_PREFIXES, ...OFFICE_PREFIXES].some((x) => p.startsWith(x)));
    expect(documented.length).toBeGreaterThanOrEqual(33);
    for (const [path, methods] of documented) {
      for (const method of methodsOf(methods as object)) {
        const url = `/api${path.replace(/\{[^}]+\}/g, randomUUID())}`;
        const res = await (request(app) as any)[method](url).set("Origin", "http://localhost:5500");
        expect({ route: `${method.toUpperCase()} ${path}`, notMounted: res.status === 404 && res.body.meta?.code === "NOT_FOUND" && res.body.meta?.message === "Not found" }).toEqual({
          route: `${method.toUpperCase()} ${path}`,
          notMounted: false,
        });
      }
    }
  });

  it("every mounted member route is documented", () => {
    const routers: Array<[string, any]> = [
      ["/auth", require("../src/routes/auth").default],
      ["/user", require("../src/routes/users").default],
      ["/organizations", require("../src/routes/organizations").default],
      ["/app", require("../src/routes/app").default],
      ["/admin/me", require("../src/routes/adminSelf").default],
      ["/admin/releases", require("../src/routes/adminReleases").default],
      ["/admin/user-management", require("../src/routes/adminUsers").default],
    ];
    const documented = new Set(
      Object.entries(spec.paths).flatMap(([p, methods]) => methodsOf(methods as object).map((m) => `${m.toUpperCase()} ${p.replace(/\{([^}]+)\}/g, ":$1")}`))
    );
    const missing = routers.flatMap(([prefix, router]) => mountedRoutes(router, prefix)).filter((r) => !documented.has(r));
    expect(missing).toEqual([]);
  });

  it("the documented access-token lifetime is the configured one", () => {
    expect(spec.components.schemas.AccessToken.properties.expires_in.enum).toEqual([AUTH.accessTokenTtlSec]);
  });
});

describe("API docs access", () => {
  const productionApp = (extra: Record<string, string>) => {
    const saved = { ...process.env };
    Object.assign(process.env, { NODE_ENV: "production", COOKIE_SECURE: "true", MAIL_HOST: "smtp.example.test", ...extra });
    let built: any;
    jest.isolateModules(() => {
      built = require("../src/app").createApp();
    });
    process.env = saved;
    return built;
  };

  it("are open in development and test", async () => {
    expect((await request(app).get("/api-docs.json")).status).toBe(200);
  });

  it("are not served at all in production without credentials", async () => {
    const prod = productionApp({ DOCS_USER: "", DOCS_PASSWORD: "" });
    expect((await request(prod).get("/api-docs.json")).status).toBe(404);
  });

  it("need basic auth in production when credentials are set", async () => {
    const prod = productionApp({ DOCS_USER: "docs", DOCS_PASSWORD: "a-long-docs-password" });
    expect((await request(prod).get("/api-docs.json")).status).toBe(401);
    expect((await request(prod).get("/api-docs.json").auth("docs", "a-long-docs-password")).status).toBe(200);
  });
});
