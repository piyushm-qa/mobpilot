// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { API, apiServer, calls, fail, http, ok } from "../helpers/api-mock";
import { form, requestState, resetRequest, runAction } from "../helpers/next-request";

vi.mock("next/headers", async () => (await import("../helpers/next-request")).nextHeadersMock());
vi.mock("next/navigation", async () => (await import("../helpers/next-request")).nextNavigationMock());

const { signInAction, signUpAction, verifyEmailAction, resetPasswordAction, forgotPasswordAction } = await import("@/features/auth/server/actions");

beforeAll(() => apiServer.listen({ onUnhandledFrame: "error" }));
afterEach(() => apiServer.resetHandlers());
afterAll(() => apiServer.close());
beforeEach(() => {
  calls.length = 0;
  resetRequest({});
});

const idle = { status: "idle" as const };
const PASSWORD = "Orbit-Lantern-4417";
const cookie = (name: string) => requestState.set.find((c) => c.name === name);

describe("signInAction", () => {
  const signedIn = () =>
    http.post(`${API}/api/auth/signin`, () => ok({ access_token: "at-1", token_type: "Bearer", expires_in: 900, refresh_token: "rt-1", user: {} }));

  it("signs in as the web_bff client, sets httpOnly session cookies and goes to a safe next", async () => {
    apiServer.use(signedIn());
    const result = await runAction(() => signInAction(idle, form({ email: " priya@example.test ", password: PASSWORD, next: "/account?tab=orgs" })));
    expect(result.redirectedTo).toBe("/account?tab=orgs");
    expect(calls[0].body).toEqual({ email: "priya@example.test", password: PASSWORD, client: "web_bff" });
    expect(cookie("mp_at")).toMatchObject({ value: "at-1", options: { httpOnly: true, sameSite: "lax", path: "/", maxAge: 840 } });
    expect(cookie("mp_rt")).toMatchObject({ value: "rt-1", options: { httpOnly: true, sameSite: "lax", path: "/", maxAge: 2592000 } });
  });

  it("ignores an off-site next (open redirect) and goes to /account", async () => {
    apiServer.use(signedIn());
    const result = await runAction(() => signInAction(idle, form({ email: "priya@example.test", password: PASSWORD, next: "//evil.example" })));
    expect(result.redirectedTo).toBe("/account");
  });

  it("returns the API's answer for wrong credentials, keeps the email, never the password, and sets no cookie", async () => {
    apiServer.use(http.post(`${API}/api/auth/signin`, () => fail(401, "INVALID_CREDENTIALS", "Email or password is incorrect.")));
    const { state } = await runAction(() => signInAction(idle, form({ email: "priya@example.test", password: "wrong" })));
    expect(state).toEqual({ status: "error", code: "INVALID_CREDENTIALS", message: "Email or password is incorrect.", fieldErrors: undefined, values: { email: "priya@example.test" } });
    expect(JSON.stringify(state)).not.toContain("wrong");
    expect(requestState.set).toEqual([]);
  });

  it("does not call the API for invalid input", async () => {
    const { state } = await runAction(() => signInAction(idle, form({ email: "not-an-email", password: "" })));
    expect(state?.fieldErrors).toMatchObject({ email: "Enter a valid email address", password: "Enter your password" });
    expect(calls).toHaveLength(0);
  });
});

describe("signUpAction", () => {
  it("sends only what the API expects (no confirm, accept_terms as true, no empty last name)", async () => {
    apiServer.use(http.post(`${API}/api/auth/signup`, () => ok({ status: "accepted" }, 202)));
    const { state } = await runAction(() =>
      signUpAction(idle, form({ first_name: "Priya", last_name: "", email: "priya@example.test", password: PASSWORD, confirm: PASSWORD, accept_terms: "on" }))
    );
    expect(state).toEqual({ status: "success", values: { email: "priya@example.test" } });
    expect(calls[0].body).toEqual({ first_name: "Priya", email: "priya@example.test", password: PASSWORD, accept_terms: true });
  });

  it("refuses an unticked terms box without calling the API", async () => {
    const { state } = await runAction(() =>
      signUpAction(idle, form({ first_name: "Priya", email: "priya@example.test", password: PASSWORD, confirm: PASSWORD }))
    );
    expect(state?.fieldErrors?.accept_terms).toBe("Accept the terms to continue");
    expect(calls).toHaveLength(0);
  });

  it("shows the API's field errors (for example a common password)", async () => {
    apiServer.use(
      http.post(`${API}/api/auth/signup`, () =>
        fail(400, "VALIDATION_FAILED", "This password is too common. Choose another one", { errors: [{ field: "password", message: "This password is too common. Choose another one" }] })
      )
    );
    const { state } = await runAction(() =>
      signUpAction(idle, form({ first_name: "Priya", email: "priya@example.test", password: "password1234", confirm: "password1234", accept_terms: "on" }))
    );
    expect(state?.fieldErrors).toEqual({ password: "This password is too common. Choose another one" });
    expect(state?.values).toEqual({ first_name: "Priya", last_name: "", email: "priya@example.test" });
  });
});

describe("verifyEmailAction and resetPasswordAction end this browser's session", () => {
  const TOKEN = "qWBkkPhnGJ4wSCRkKa7Vm2tJmoQbSAbjdssdKy9xi-0";

  it("verify: on success the API revoked every session, so the cookies go too", async () => {
    resetRequest({ mp_at: "at", mp_rt: "rt" });
    apiServer.use(http.post(`${API}/api/auth/verify-email`, () => ok({ ok: true })));
    const { state } = await runAction(() => verifyEmailAction(idle, form({ token: TOKEN })));
    expect(state).toEqual({ status: "success" });
    expect(requestState.set.filter((c) => c.options.maxAge === 0).map((c) => c.name).sort()).toEqual(["mp_at", "mp_rt", "mp_se"]);
  });

  it("verify: a malformed token never reaches the API", async () => {
    const { state } = await runAction(() => verifyEmailAction(idle, form({ token: "x" })));
    expect(state?.code).toBe("LINK_INVALID");
    expect(calls).toHaveLength(0);
  });

  it("reset: clears the session and goes to sign-in", async () => {
    resetRequest({ mp_at: "at", mp_rt: "rt" });
    apiServer.use(http.post(`${API}/api/auth/reset-password`, () => ok({ ok: true })));
    const result = await runAction(() => resetPasswordAction(idle, form({ token: TOKEN, password: "Harbor-Quill-8823", confirm: "Harbor-Quill-8823" })));
    expect(result.redirectedTo).toBe("/signin?reset=1");
    expect(calls[0].body).toEqual({ token: TOKEN, password: "Harbor-Quill-8823" });
    expect(requestState.set.filter((c) => c.options.maxAge === 0)).toHaveLength(3);
  });

  it("reset: a used link comes back as LINK_INVALID", async () => {
    apiServer.use(http.post(`${API}/api/auth/reset-password`, () => fail(400, "LINK_INVALID", "This link is invalid or has expired.")));
    const { state } = await runAction(() => resetPasswordAction(idle, form({ token: TOKEN, password: "Harbor-Quill-8823", confirm: "Harbor-Quill-8823" })));
    expect(state?.code).toBe("LINK_INVALID");
  });
});

describe("forgotPasswordAction", () => {
  it("answers the same way for any email (the API decides; no enumeration here either)", async () => {
    apiServer.use(http.post(`${API}/api/auth/forgot-password`, () => ok({ status: "accepted" }, 202)));
    const { state } = await runAction(() => forgotPasswordAction(idle, form({ email: "nobody@example.test" })));
    expect(state).toEqual({ status: "success", values: { email: "nobody@example.test" } });
  });

  it("forwards the visitor's IP so the API's rate limit is per visitor", async () => {
    apiServer.use(http.post(`${API}/api/auth/forgot-password`, () => ok({ status: "accepted" }, 202)));
    await runAction(() => forgotPasswordAction(idle, form({ email: "nobody@example.test" })));
    expect(calls[0].headers.get("x-forwarded-for")).toBe("203.0.113.7");
  });
});
