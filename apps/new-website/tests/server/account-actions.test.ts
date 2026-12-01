// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { API, apiServer, calls, fail, http, ok } from "../helpers/api-mock";
import { form, refreshMock, requestState, resetRequest, runAction } from "../helpers/next-request";

vi.mock("next/headers", async () => (await import("../helpers/next-request")).nextHeadersMock());
vi.mock("next/navigation", async () => (await import("../helpers/next-request")).nextNavigationMock());
vi.mock("next/cache", async () => (await import("../helpers/next-request")).nextCacheMock());

const { createOrganizationAction, retryProvisioningAction, signOutAction, signOutEverywhereAction } = await import(
  "@/features/account/server/actions"
);

beforeAll(() => apiServer.listen({ onUnhandledFrame: "error" }));
afterEach(() => apiServer.resetHandlers());
afterAll(() => apiServer.close());
beforeEach(() => {
  calls.length = 0;
  refreshMock.mockClear();
});

const idle = { status: "idle" as const };
const KEY = "4f2c8a1e-0b7d-4c55-9a3e-1d2f3a4b5c6d";
const ORG = "10da2a95-d7eb-4878-9c52-d906ae319f18";
const signedIn = () => resetRequest({ mp_at: "at-1", mp_rt: "rt-1" });
const created = () =>
  http.post(`${API}/api/organizations/create`, () =>
    ok({ organization: { uuid: ORG, name: "Acme QA Lab", slug: "acme-qa-lab", provisioning_status: "pending" } }, 202)
  );

describe("createOrganizationAction", () => {
  it("unauthenticated: sends nobody's request and goes to sign-in", async () => {
    resetRequest({});
    const result = await runAction(() => createOrganizationAction(idle, form({ name: "Acme", idempotency_key: KEY })));
    expect(result.redirectedTo).toBe("/signin?next=%2Faccount");
    expect(calls).toHaveLength(0);
  });

  it("invalid: validates before calling the API", async () => {
    signedIn();
    const { state } = await runAction(() => createOrganizationAction(idle, form({ name: "A", idempotency_key: KEY })));
    expect(state?.fieldErrors?.name).toBe("Use at least 2 characters");
    expect(calls).toHaveLength(0);
  });

  it("success: bearer token, idempotency key and time zone go to the API, then the page refreshes", async () => {
    signedIn();
    apiServer.use(created());
    const { state } = await runAction(() =>
      createOrganizationAction(idle, form({ name: " Acme QA Lab ", time_zone: "Asia/Kolkata", idempotency_key: KEY }))
    );
    expect(state).toEqual({ status: "success", organization: { uuid: ORG, name: "Acme QA Lab" } });
    expect(calls[0].headers.get("authorization")).toBe("Bearer at-1");
    expect(calls[0].headers.get("idempotency-key")).toBe(KEY);
    expect(calls[0].body).toEqual({ name: "Acme QA Lab", time_zone: "Asia/Kolkata" });
    expect(refreshMock).toHaveBeenCalledTimes(1);
  });

  it("not authorized: the API's refusal is shown, not hidden (unverified email)", async () => {
    signedIn();
    apiServer.use(http.post(`${API}/api/organizations/create`, () => fail(403, "EMAIL_NOT_VERIFIED", "Verify your email before creating an organization.")));
    const { state } = await runAction(() => createOrganizationAction(idle, form({ name: "Acme", idempotency_key: KEY })));
    expect(state).toMatchObject({ status: "error", code: "EMAIL_NOT_VERIFIED", values: { name: "Acme" } });
    expect(refreshMock).not.toHaveBeenCalled();
  });

  it("a session revoked elsewhere goes through /api/session/end", async () => {
    signedIn();
    apiServer.use(http.post(`${API}/api/organizations/create`, () => fail(401, "UNAUTHENTICATED")));
    const result = await runAction(() => createOrganizationAction(idle, form({ name: "Acme", idempotency_key: KEY })));
    expect(result.redirectedTo).toBe("/api/session/end?next=%2Faccount");
  });
});

describe("retryProvisioningAction", () => {
  it("refuses an id that is not a uuid without calling the API (no path tricks)", async () => {
    signedIn();
    const { state } = await runAction(() => retryProvisioningAction("../users/self"));
    expect(state?.code).toBe("NOT_FOUND");
    expect(calls).toHaveLength(0);
  });

  it("leaves the role check to the API and reports its refusal", async () => {
    signedIn();
    apiServer.use(
      http.post(`${API}/api/organizations/retry-provisioning/${ORG}`, () => fail(403, "FORBIDDEN", "Only the Owner or an Admin can retry setting up the organization."))
    );
    const { state } = await runAction(() => retryProvisioningAction(ORG));
    expect(state).toMatchObject({ status: "error", code: "FORBIDDEN" });
  });
});

describe("sign out", () => {
  it("ends the session on the API (body channel), clears the cookies and goes to sign-in", async () => {
    signedIn();
    apiServer.use(http.post(`${API}/api/auth/logout`, () => ok({ ok: true })));
    const result = await runAction(() => signOutAction());
    expect(calls[0].body).toEqual({ refresh_token: "rt-1", client: "web_bff" });
    expect(result.redirectedTo).toBe("/signin?signed_out=signed_out");
    expect(requestState.set.filter((c) => c.options.maxAge === 0).map((c) => c.name).sort()).toEqual(["mp_at", "mp_rt", "mp_se"]);
  });

  it("still signs this browser out when the API cannot be reached", async () => {
    signedIn();
    apiServer.use(http.post(`${API}/api/auth/logout`, () => Response.error()));
    const result = await runAction(() => signOutAction());
    expect(result.redirectedTo).toBe("/signin?signed_out=signed_out");
    expect(requestState.set.filter((c) => c.options.maxAge === 0)).toHaveLength(3);
  });

  it("everywhere: says so only when the API confirmed it", async () => {
    signedIn();
    apiServer.use(http.post(`${API}/api/auth/logout-all`, () => ok({ ok: true, sessions: 2 })));
    expect((await runAction(() => signOutEverywhereAction())).redirectedTo).toBe("/signin?signed_out=everywhere");
    expect(calls[0].headers.get("authorization")).toBe("Bearer at-1");

    signedIn();
    apiServer.use(http.post(`${API}/api/auth/logout-all`, () => fail(503, "SERVICE_UNAVAILABLE")));
    expect((await runAction(() => signOutEverywhereAction())).redirectedTo).toBe("/signin?signed_out=partial");
  });
});
