// @vitest-environment node
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRefreshStore } from "@/lib/server/refresh";
import { API, apiServer, calls, fail, http, ok } from "../helpers/api-mock";
import { requestState, resetRequest } from "../helpers/next-request";

vi.mock("next/headers", async () => (await import("../helpers/next-request")).nextHeadersMock());

const { GET } = await import("@/app/api/session/end/route");

beforeAll(() => apiServer.listen({ onUnhandledFrame: "error" }));
afterEach(() => apiServer.resetHandlers());
afterAll(() => apiServer.close());
beforeEach(() => {
  calls.length = 0;
  resetRefreshStore();
});

const call = (next = "/account") => GET(new NextRequest(`http://localhost:3000/api/session/end?next=${encodeURIComponent(next)}`));
const deleted = () => requestState.set.filter((c) => c.options.maxAge === 0).map((c) => c.name).sort();

describe("GET /api/session/end", () => {
  it("with no session, clears what is left and goes to sign-in", async () => {
    resetRequest({});
    const res = await call();
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("http://localhost:3000/signin?reason=ended&next=%2Faccount");
    expect(calls).toHaveLength(0);
  });

  it("asks the API first: if the session still refreshes, it keeps it and goes back once", async () => {
    resetRequest({ mp_rt: "rt-1", mp_at: "stale" });
    apiServer.use(http.post(`${API}/api/auth/refresh-token`, () => ok({ access_token: "at-2", expires_in: 900, refresh_token: "rt-2" })));
    const res = await call("/account");
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("http://localhost:3000/account");
    const set = Object.fromEntries(requestState.set.map((c) => [c.name, c.value]));
    expect(set).toMatchObject({ mp_at: "at-2", mp_rt: "rt-2", mp_se: "1" });
  });

  it("signs out only after the API confirms the session is over (401)", async () => {
    resetRequest({ mp_rt: "rt-dead", mp_at: "stale" });
    apiServer.use(http.post(`${API}/api/auth/refresh-token`, () => fail(401, "UNAUTHENTICATED")));
    const res = await call();
    expect(res.headers.get("location")).toContain("/signin?reason=ended");
    expect(deleted()).toEqual(["mp_at", "mp_rt", "mp_se"]);
  });

  it("stops a loop: a second attempt within 30 s ends the session without asking again", async () => {
    resetRequest({ mp_rt: "rt-1", mp_se: "1" });
    const res = await call();
    expect(res.headers.get("location")).toContain("/signin?reason=ended");
    expect(calls).toHaveLength(0);
    expect(deleted()).toEqual(["mp_at", "mp_rt", "mp_se"]);
  });

  it("never signs out on a network error: it offers a retry instead", async () => {
    resetRequest({ mp_rt: "rt-1" });
    apiServer.use(http.post(`${API}/api/auth/refresh-token`, () => Response.error()));
    const res = await call();
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("5");
    expect(await res.text()).toContain("You are still signed in");
    expect(deleted()).toEqual([]);
  });

  it("refuses to send anyone off-site: next=//evil.example becomes /account", async () => {
    resetRequest({});
    const res = await call("//evil.example");
    expect(res.headers.get("location")).toBe("http://localhost:3000/signin?reason=ended&next=%2Faccount");
  });
});
