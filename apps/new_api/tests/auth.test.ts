import request from "supertest";
import jwt from "jsonwebtoken";
import { db } from "../src/models";
import { clock } from "../src/utils/clock";
import { identityProvider } from "../src/services/identityProvider";
import { issueAccessToken } from "../src/services/memberTokenService";
import {
  PASSWORD, WEB, bearer, expectEnvelope, expectSession, expectUser, login, mailsTo, makeApp, refreshCookie,
  settle, signup, signupAndVerify, tokenFrom, uniqueEmail, verifiedUser, waitForMail,
} from "./helpers/api";

const app = makeApp();
afterEach(() => clock.reset());

const refreshWithCookie = (cookie: string, origin: string | null = WEB) => {
  const r = request(app).post("/api/auth/refresh-token").set("Cookie", `mp_rt=${cookie}`);
  return origin ? r.set("Origin", origin) : r;
};

describe("POST /api/auth/signup", () => {
  it("creates an account and emails a verification link (WF01 main flow)", async () => {
    const email = uniqueEmail();
    const res = await signup(app, email);
    expect(expectEnvelope(res, 202)).toEqual({ status: "accepted" });
    const mail = await waitForMail(email);
    expect(mail.subject).toBe("Verify your email for MobPilot");
    expect(mail.context.buttonLink).toMatch(/^http:\/\/localhost:5500\/verify-email#token=[A-Za-z0-9_-]{43}$/);
  });

  it("stores the password only as a bcrypt hash and the email normalised (BR-01)", async () => {
    const email = `  Mixed.Case.${Date.now()}@Example.TEST `;
    await signup(app, email).expect(202);
    const user = await db.User.findOne({ where: { email_normalized: email.trim().toLowerCase() } });
    expect(user.get("email")).toBe(email.trim());
    expect(user.get("password")).toMatch(/^\$2[aby]\$\d{2}\$/);
    expect(user.get("password")).not.toContain(PASSWORD);
    expect(user.get("terms_version")).toBe("2026-11-draft");
  });

  it("answers an existing email exactly like a new one and mails the owner instead (no enumeration)", async () => {
    const email = await signupAndVerify(app);
    const before = mailsTo(email).length;
    const res = await signup(app, email);
    expect(expectEnvelope(res, 202)).toEqual({ status: "accepted" });
    const mail = await waitForMail(email, before);
    expect(mail.subject).toBe("You already have a MobPilot account");
  });

  it("sends the \"account exists\" email at most once per 15 minutes", async () => {
    const email = await signupAndVerify(app);
    await signup(app, email).expect(202);
    await waitForMail(email, 1);
    const count = mailsTo(email).length;
    await signup(app, email).expect(202);
    await settle();
    expect(mailsTo(email)).toHaveLength(count);
    clock.advance(16 * 60_000);
    await signup(app, email).expect(202);
    await waitForMail(email, count);
  });

  it("someone who registered your email first cannot keep it: signing up sends a set-password link (pre-registration hijack)", async () => {
    const email = uniqueEmail("victim");
    await signup(app, email, { password: "attacker chosen password" }).expect(202);
    await waitForMail(email);
    clock.advance(61_000);
    await signup(app, email, { first_name: "Real" }).expect(202);
    const mail = await waitForMail(email, 1);
    expect(mail.subject).toBe("Finish setting up your MobPilot account");
    expect(mail.context.buttonLink).toContain("/reset-password#token=");
    await request(app).post("/api/auth/reset-password").send({ token: tokenFrom(mail), password: PASSWORD }).expect(200);
    const attacker = await request(app).post("/api/auth/signin").send({ email, password: "attacker chosen password" });
    expectEnvelope(attacker, 401, "INVALID_CREDENTIALS");
    const owner = await login(app, email);
    const me = await request(app).get("/api/user/self").set(bearer(owner.accessToken));
    expect(expectUser(expectEnvelope(me, 200)).email_verified).toBe(true);
  });

  it.each([
    ["a short password", { password: "short" }, "password"],
    ["a password with the email in it", { password: "" }, "password"],
    ["a common password", { password: "password1234" }, "password"],
    ["a password over 72 bytes", { password: "é".repeat(40) }, "password"],
    ["no terms", { accept_terms: false }, "accept_terms"],
    ["a bad email", { email: "not-an-email" }, "email"],
    ["no first name", { first_name: "" }, "first_name"],
  ])("rejects %s with 400 VALIDATION_FAILED", async (_label, override, field) => {
    const email = uniqueEmail();
    const body = { ...override } as Record<string, unknown>;
    if (_label === "a password with the email in it") body.password = `xx${email}xx`;
    const res = await signup(app, email, body);
    const data = expectEnvelope(res, 400, "VALIDATION_FAILED");
    expect(data.errors.map((e: any) => e.field)).toContain(field);
  });

  it("accepts an 8-character password and rejects a 7-character one (BR-02 minimum)", async () => {
    const short = await signup(app, uniqueEmail(), { password: "k7#mQ2v" });
    const data = expectEnvelope(short, 400, "VALIDATION_FAILED");
    expect(data.errors).toEqual(expect.arrayContaining([expect.objectContaining({ field: "password", message: "Use at least 8 characters" })]));
    expectEnvelope(await signup(app, uniqueEmail(), { password: "k7#mQ2vz" }), 202);
  });

  it("rejects common 8-character passwords", async () => {
    const res = await signup(app, uniqueEmail(), { password: "12345678" });
    expect(expectEnvelope(res, 400, "VALIDATION_FAILED").errors.map((e: any) => e.field)).toContain("password");
  });

  it("reports every invalid field in one response (terms and password together)", async () => {
    const res = await signup(app, uniqueEmail(), { password: "short", accept_terms: false });
    const fields = expectEnvelope(res, 400, "VALIDATION_FAILED").errors.map((e: any) => e.field).sort();
    expect(fields).toEqual(["accept_terms", "password"]);
  });

  it("rejects fields the action does not take, and malformed JSON, without a 500", async () => {
    const extra = await signup(app, uniqueEmail(), { role: "admin" });
    expectEnvelope(extra, 400, "UNEXPECTED_FIELDS");
    const bad = await request(app).post("/api/auth/signup").set("Content-Type", "application/json").send("{oops");
    expectEnvelope(bad, 400, "MALFORMED_BODY");
  });
});

describe("email verification", () => {
  it("verifies once; the same link cannot be used again (BR-04)", async () => {
    const email = uniqueEmail();
    await signup(app, email).expect(202);
    const token = tokenFrom(await waitForMail(email));
    expectEnvelope(await request(app).post("/api/auth/verify-email").send({ token }), 200);
    expectEnvelope(await request(app).post("/api/auth/verify-email").send({ token }), 400, "LINK_INVALID");
  });

  it("verifying the email ends sessions opened before verification", async () => {
    const email = uniqueEmail();
    await signup(app, email).expect(202);
    const before = await login(app, email);
    await request(app).post("/api/auth/verify-email").send({ token: tokenFrom(await waitForMail(email)) }).expect(200);
    expectEnvelope(await request(app).get("/api/user/self").set(bearer(before.accessToken)), 401, "UNAUTHENTICATED");
  });

  it("rejects an expired link (24 hours)", async () => {
    const email = uniqueEmail();
    await signup(app, email).expect(202);
    const token = tokenFrom(await waitForMail(email));
    clock.advance(24 * 3_600_000 + 60_000);
    expectEnvelope(await request(app).post("/api/auth/verify-email").send({ token }), 400, "LINK_INVALID");
  });

  it("resend respects the 60 s cooldown, and a new link invalidates the old one", async () => {
    const email = uniqueEmail();
    await signup(app, email).expect(202);
    const first = tokenFrom(await waitForMail(email));
    await request(app).post("/api/auth/resend-verification").send({ email }).expect(202);
    await settle();
    expect(mailsTo(email)).toHaveLength(1);
    clock.advance(61_000);
    await request(app).post("/api/auth/resend-verification").send({ email }).expect(202);
    const second = tokenFrom(await waitForMail(email, 1));
    expectEnvelope(await request(app).post("/api/auth/verify-email").send({ token: first }), 400, "LINK_INVALID");
    expectEnvelope(await request(app).post("/api/auth/verify-email").send({ token: second }), 200);
  });

  it("resend for an unknown email looks identical and sends nothing", async () => {
    const email = uniqueEmail("ghost");
    expect(expectEnvelope(await request(app).post("/api/auth/resend-verification").send({ email }), 202)).toEqual({ status: "accepted" });
    await settle();
    expect(mailsTo(email)).toHaveLength(0);
  });
});

describe("POST /api/auth/signin", () => {
  it("returns an access token and sets the refresh token as a Secure httpOnly cookie for web", async () => {
    const email = await signupAndVerify(app);
    const res = await request(app).post("/api/auth/signin").send({ email, password: PASSWORD });
    expectSession(expectEnvelope(res, 200), false);
    const cookie = ([] as string[]).concat(res.headers["set-cookie"] as any).find((c) => c.startsWith("mp_rt="))!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Secure/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\/api\/auth/);
  });

  it("returns the refresh token in the body only for the desktop client", async () => {
    const email = await signupAndVerify(app);
    await db.User.update({ desktop_access: true }, { where: { email_normalized: email } });
    const res = await request(app).post("/api/auth/signin").send({ email, password: PASSWORD, client: "desktop", device_name: "Test PC" });
    const data = expectSession(expectEnvelope(res, 200), true, true);
    expect(data.refresh_token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(refreshCookie(res)).toBeUndefined();
  });

  it("lets an unverified user sign in, reporting email_verified=false", async () => {
    const email = uniqueEmail();
    await signup(app, email).expect(202);
    const res = await request(app).post("/api/auth/signin").send({ email, password: PASSWORD });
    expect(expectSession(expectEnvelope(res, 200), false).user.email_verified).toBe(false);
  });

  it("gives the same 401 for a wrong password and an unknown email (no enumeration)", async () => {
    const email = await signupAndVerify(app);
    const wrong = await request(app).post("/api/auth/signin").send({ email, password: "wrong password here" });
    const unknown = await request(app).post("/api/auth/signin").send({ email: uniqueEmail("ghost"), password: "wrong password here" });
    expectEnvelope(wrong, 401, "INVALID_CREDENTIALS");
    expectEnvelope(unknown, 401, "INVALID_CREDENTIALS");
    expect(wrong.body.meta.message).toBe(unknown.body.meta.message);
  });

  it("pauses sign-in from one IP after 10 failures in 15 minutes, even for the right password, then resumes (BR-03)", async () => {
    const email = await signupAndVerify(app);
    for (let i = 0; i < 10; i++) await request(app).post("/api/auth/signin").send({ email, password: "wrong password here" }).expect(401);
    const paused = await request(app).post("/api/auth/signin").send({ email, password: PASSWORD });
    expectEnvelope(paused, 401, "INVALID_CREDENTIALS");
    clock.advance(16 * 60_000);
    await login(app, email);
  });

  it("failures from an attacker's IP do not lock the real user out from their own network", async () => {
    const email = await signupAndVerify(app);
    const user = await db.User.findOne({ where: { email_normalized: email } });
    for (let i = 0; i < 10; i++) {
      await db.sequelize.transaction((t: any) => identityProvider.checkPassword(user.get("id"), "wrong password here", clock.now(), "203.0.113.9", t));
    }
    const attacker = await db.sequelize.transaction((t: any) => identityProvider.checkPassword(user.get("id"), PASSWORD, clock.now(), "203.0.113.9", t));
    const home = await db.sequelize.transaction((t: any) => identityProvider.checkPassword(user.get("id"), PASSWORD, clock.now(), "198.51.100.7", t));
    expect(attacker.result).toBe("locked");
    expect(home.result).toBe("ok");
  });

  it("guessing spread over many IPs hits the account-wide ceiling (50 per 15 minutes)", async () => {
    const email = await signupAndVerify(app);
    const user = await db.User.findOne({ where: { email_normalized: email } });
    for (let ip = 0; ip < 50; ip++) {
      await db.sequelize.transaction((t: any) => identityProvider.checkPassword(user.get("id"), "wrong password here", clock.now(), `192.0.2.${ip}`, t));
    }
    const fresh = await db.sequelize.transaction((t: any) => identityProvider.checkPassword(user.get("id"), PASSWORD, clock.now(), "198.51.100.200", t));
    expect(fresh.result).toBe("locked");
  });

  it("tells a suspended account so only after the right password (403 ACCOUNT_SUSPENDED)", async () => {
    const email = await signupAndVerify(app);
    await db.User.update({ is_suspended: true }, { where: { email_normalized: email } });
    expectEnvelope(await request(app).post("/api/auth/signin").send({ email, password: "wrong password here" }), 401, "INVALID_CREDENTIALS");
    expectEnvelope(await request(app).post("/api/auth/signin").send({ email, password: PASSWORD }), 403, "ACCOUNT_SUSPENDED");
  });
});

describe("GET /api/user/self (member authentication)", () => {
  it("requires a valid bearer token", async () => {
    expectEnvelope(await request(app).get("/api/user/self"), 401, "UNAUTHENTICATED");
    expectEnvelope(await request(app).get("/api/user/self").set(bearer("garbage")), 401, "UNAUTHENTICATED");
  });

  it("returns the account in the documented shape", async () => {
    const { accessToken, email } = { ...(await (async () => { const e = await signupAndVerify(app); return { email: e, ...(await login(app, e)) }; })()) };
    const me = expectUser(expectEnvelope(await request(app).get("/api/user/self").set(bearer(accessToken)), 200));
    expect(me.email).toBe(email);
    expect(me.name).toBe("Test User");
  });

  it("rejects an unsigned token (alg none), a token signed with another secret, and an admin-panel token", async () => {
    const email = await signupAndVerify(app);
    const { accessToken } = await login(app, email);
    const claims = jwt.decode(accessToken) as any;
    const unsigned = jwt.sign({ ...claims }, "", { algorithm: "none" as any });
    const otherSecret = jwt.sign({ ...claims }, "another-secret-that-is-long-enough-0123456789");
    const admin = issueAccessToken({ userUuid: claims.sub, sessionUuid: claims.sid }, "admin").token;
    for (const token of [unsigned, otherSecret, admin]) {
      expectEnvelope(await request(app).get("/api/user/self").set(bearer(token)), 401, "UNAUTHENTICATED");
    }
  });

  it("rejects a member token on admin routes", async () => {
    const email = await signupAndVerify(app);
    const { accessToken } = await login(app, email);
    expectEnvelope(await request(app).get("/api/admin/user-management/users").set(bearer(accessToken)), 401, "UNAUTHENTICATED");
  });

  it("rejects an expired access token (15 minutes)", async () => {
    const email = await signupAndVerify(app);
    const { accessToken } = await login(app, email);
    clock.advance(15 * 60_000 + 5_000);
    expectEnvelope(await request(app).get("/api/user/self").set(bearer(accessToken)), 401, "UNAUTHENTICATED");
  });
});

describe("refresh token rotation and sign-out", () => {
  it("needs an allowed Origin for the cookie channel (CSRF guard)", async () => {
    const email = await signupAndVerify(app);
    const { cookie } = await login(app, email);
    expectEnvelope(await refreshWithCookie(cookie, null), 403, "ORIGIN_NOT_ALLOWED");
    expectEnvelope(await refreshWithCookie(cookie, "https://evil.example"), 403, "ORIGIN_NOT_ALLOWED");
    const ok = await refreshWithCookie(cookie);
    expect(Object.keys(expectEnvelope(ok, 200)).sort()).toEqual(["access_token", "expires_in", "token_type"]);
  });

  it("rotates the cookie on every refresh", async () => {
    const email = await signupAndVerify(app);
    const { cookie } = await login(app, email);
    const first = await refreshWithCookie(cookie).expect(200);
    const next = refreshCookie(first)!;
    expect(next).toBeDefined();
    expect(next).not.toBe(cookie);
    await refreshWithCookie(next).expect(200);
  });

  it("treats reuse of a rotated refresh token as theft and revokes the whole session", async () => {
    const email = await signupAndVerify(app);
    const { cookie, accessToken } = await login(app, email);
    const rotated = refreshCookie(await refreshWithCookie(cookie).expect(200))!;
    clock.advance(6_000);
    expectEnvelope(await refreshWithCookie(cookie), 401, "UNAUTHENTICATED");
    expectEnvelope(await refreshWithCookie(rotated), 401, "UNAUTHENTICATED");
    expectEnvelope(await request(app).get("/api/user/self").set(bearer(accessToken)), 401, "UNAUTHENTICATED");
  });

  it("two tabs refreshing at once (within 5 s, successor unused) do not end the session", async () => {
    const email = await signupAndVerify(app);
    const { cookie } = await login(app, email);
    const rotated = refreshCookie(await refreshWithCookie(cookie).expect(200))!;
    expectEnvelope(await refreshWithCookie(cookie), 401, "UNAUTHENTICATED");
    await refreshWithCookie(rotated).expect(200);
  });

  it("the desktop channel uses the body and cannot be refreshed through the cookie", async () => {
    const email = await signupAndVerify(app);
    await db.User.update({ desktop_access: true }, { where: { email_normalized: email } });
    const signin = await request(app).post("/api/auth/signin").send({ email, password: PASSWORD, client: "desktop" });
    const token = signin.body.data.refresh_token;
    const viaBody = await request(app).post("/api/auth/refresh-token").send({ refresh_token: token });
    expect(expectEnvelope(viaBody, 200).refresh_token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expectEnvelope(await refreshWithCookie(viaBody.body.data.refresh_token), 401, "UNAUTHENTICATED");
  });

  it("web_bff (the website's server) gets the refresh token in the body and rotates it there, with no Origin", async () => {
    const email = await signupAndVerify(app);
    const signin = await request(app).post("/api/auth/signin").send({ email, password: PASSWORD, client: "web_bff" });
    const first = expectSession(expectEnvelope(signin, 200), true).refresh_token;
    expect(refreshCookie(signin)).toBeUndefined();
    const session = await db.UserSession.findOne({ where: {}, order: [["id", "DESC"]] });
    expect(session.get("client")).toBe("web_bff");
    const rotated = await request(app).post("/api/auth/refresh-token").send({ refresh_token: first, client: "web_bff" });
    const second = expectEnvelope(rotated, 200).refresh_token;
    expect(second).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(refreshCookie(rotated)).toBeUndefined();
    await request(app)
      .post("/api/auth/logout")
      .send({ refresh_token: second, client: "web_bff" })
      .expect(200);
    expectEnvelope(await request(app).post("/api/auth/refresh-token").send({ refresh_token: second, client: "web_bff" }), 401, "UNAUTHENTICATED");
  });

  it("the session pins its client: a web_bff token presented as desktop (or via the cookie) is refused", async () => {
    const email = await signupAndVerify(app);
    const asDesktop = (await request(app).post("/api/auth/signin").send({ email, password: PASSWORD, client: "web_bff" })).body.data.refresh_token;
    expectEnvelope(await request(app).post("/api/auth/refresh-token").send({ refresh_token: asDesktop }), 401, "UNAUTHENTICATED");
    const viaCookie = (await request(app).post("/api/auth/signin").send({ email, password: PASSWORD, client: "web_bff" })).body.data.refresh_token;
    expectEnvelope(await refreshWithCookie(viaCookie), 401, "UNAUTHENTICATED");
  });

  it("refuses a client name without a refresh token, and an unknown body client", async () => {
    expectEnvelope(await request(app).post("/api/auth/refresh-token").set("Origin", WEB).send({ client: "web_bff" }), 400, "VALIDATION_FAILED");
    expectEnvelope(
      await request(app).post("/api/auth/refresh-token").send({ refresh_token: "x".repeat(43), client: "web" }),
      400,
      "VALIDATION_FAILED"
    );
  });

  it("sign-out revokes the session on the server, not just the cookie", async () => {
    const email = await signupAndVerify(app);
    const { cookie, accessToken } = await login(app, email);
    const out = await request(app).post("/api/auth/logout").set("Origin", WEB).set("Cookie", `mp_rt=${cookie}`);
    expectEnvelope(out, 200);
    expect(([] as string[]).concat(out.headers["set-cookie"] as any).some((c) => /^mp_rt=;/.test(c))).toBe(true);
    // Replay the old credentials from an independent request.
    expectEnvelope(await request(app).get("/api/user/self").set(bearer(accessToken)), 401, "UNAUTHENTICATED");
    expectEnvelope(await refreshWithCookie(cookie), 401, "UNAUTHENTICATED");
  });

  it("sign-out works with an expired access token, and is idempotent", async () => {
    const email = await signupAndVerify(app);
    const { cookie } = await login(app, email);
    clock.advance(20 * 60_000);
    await request(app).post("/api/auth/logout").set("Origin", WEB).set("Cookie", `mp_rt=${cookie}`).expect(200);
    await request(app).post("/api/auth/logout").set("Origin", WEB).set("Cookie", `mp_rt=${cookie}`).expect(200);
    expectEnvelope(await refreshWithCookie(cookie), 401, "UNAUTHENTICATED");
  });

  it("\"sign out of all devices\" ends every session of the user only", async () => {
    const email = await signupAndVerify(app);
    const a = await login(app, email);
    const b = await login(app, email);
    const otherEmail = await signupAndVerify(app);
    const other = await login(app, otherEmail);
    expectEnvelope(await request(app).post("/api/auth/logout-all").set(bearer(a.accessToken)), 200);
    expectEnvelope(await request(app).get("/api/user/self").set(bearer(b.accessToken)), 401, "UNAUTHENTICATED");
    expectEnvelope(await refreshWithCookie(b.cookie), 401, "UNAUTHENTICATED");
    expectEnvelope(await request(app).get("/api/user/self").set(bearer(other.accessToken)), 200);
  });
});

describe("password reset", () => {
  it("unknown email: same 202, no email sent", async () => {
    const email = uniqueEmail("ghost");
    expect(expectEnvelope(await request(app).post("/api/auth/forgot-password").send({ email }), 202)).toEqual({ status: "accepted" });
    await settle();
    expect(mailsTo(email)).toHaveLength(0);
  });

  it("sets the new password, ends every session and works once (BR-04, BR-05)", async () => {
    const email = await signupAndVerify(app);
    const session = await login(app, email);
    const before = mailsTo(email).length;
    await request(app).post("/api/auth/forgot-password").send({ email }).expect(202);
    const token = tokenFrom(await waitForMail(email, before));
    const newPassword = "a brand new long passphrase";
    expectEnvelope(await request(app).post("/api/auth/reset-password").send({ token, password: newPassword }), 200);
    expect((await waitForMail(email, before + 1)).templateName).toBe("password-changed");
    expectEnvelope(await request(app).get("/api/user/self").set(bearer(session.accessToken)), 401, "UNAUTHENTICATED");
    expectEnvelope(await request(app).post("/api/auth/reset-password").send({ token, password: "yet another long passphrase" }), 400, "LINK_INVALID");
    await login(app, email, newPassword);
  });

  it("expires after 60 minutes", async () => {
    const email = await signupAndVerify(app);
    await request(app).post("/api/auth/forgot-password").send({ email }).expect(202);
    const token = tokenFrom(await waitForMail(email, 1));
    clock.advance(61 * 60_000);
    expectEnvelope(await request(app).post("/api/auth/reset-password").send({ token, password: "a brand new long passphrase" }), 400, "LINK_INVALID");
  });

  it("a weak new password is rejected and the link stays usable", async () => {
    const email = await signupAndVerify(app);
    await request(app).post("/api/auth/forgot-password").send({ email }).expect(202);
    const token = tokenFrom(await waitForMail(email, 1));
    expectEnvelope(await request(app).post("/api/auth/reset-password").send({ token, password: "short" }), 400, "VALIDATION_FAILED");
    expectEnvelope(await request(app).post("/api/auth/reset-password").send({ token, password: `${email}-long-enough` }), 400, "VALIDATION_FAILED");
    expectEnvelope(await request(app).post("/api/auth/reset-password").send({ token, password: "a brand new long passphrase" }), 200);
  });

  it("clears a sign-in pause (BR-03)", async () => {
    const email = await signupAndVerify(app);
    for (let i = 0; i < 10; i++) await request(app).post("/api/auth/signin").send({ email, password: "wrong password here" }).expect(401);
    await request(app).post("/api/auth/forgot-password").send({ email }).expect(202);
    const token = tokenFrom(await waitForMail(email, 1));
    await request(app).post("/api/auth/reset-password").send({ token, password: "a brand new long passphrase" }).expect(200);
    await login(app, email, "a brand new long passphrase");
  });
});

describe("platform behaviour", () => {
  it("health check", async () => {
    expect(expectEnvelope(await request(app).get("/api/health"), 200).status).toBe("OK");
  });

  it("CORS: the allowed origin gets credentials, other origins get no CORS headers", async () => {
    const ok = await request(app).options("/api/auth/refresh-token").set("Origin", WEB).set("Access-Control-Request-Method", "POST");
    expect(ok.headers["access-control-allow-origin"]).toBe(WEB);
    expect(ok.headers["access-control-allow-credentials"]).toBe("true");
    const evil = await request(app).options("/api/auth/refresh-token").set("Origin", "https://evil.example").set("Access-Control-Request-Method", "POST");
    expect(evil.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("unknown routes return the standard envelope", async () => {
    expectEnvelope(await request(app).get("/api/nope"), 404, "NOT_FOUND");
  });

  it("writes a hash-chained platform audit trail without secrets", async () => {
    const email = await signupAndVerify(app);
    await login(app, email);
    const rows = await db.AuditLog.findAll({ where: { chain_key: "platform" }, order: [["id", "ASC"]] });
    expect(rows.length).toBeGreaterThan(2);
    for (let i = 1; i < rows.length; i++) expect(rows[i].get("prev_hash")).toBe(rows[i - 1].get("hash"));
    const text = JSON.stringify(rows.map((r: any) => r.toJSON()));
    expect(text).not.toContain(PASSWORD);
    expect(text).not.toMatch(/mp_rt|#token=/);
    const actions = rows.map((r: any) => r.get("action"));
    expect(actions).toEqual(expect.arrayContaining(["user.signup", "user.email_verified", "user.login"]));
  });
});

describe("office setup: desktop access, the permit, sign-up off and lost refresh answers", () => {
  const desktopUser = async () => {
    const email = await signupAndVerify(app);
    await db.User.update({ desktop_access: true }, { where: { email_normalized: email } });
    return email;
  };
  const desktopSignin = (email: string, password = PASSWORD) =>
    request(app).post("/api/auth/signin").send({ email, password, client: "desktop", device_name: "QA-PC-07", client_platform: "linux", client_version: "4.1.0" });
  const desktopRefresh = (token: string) => request(app).post("/api/auth/refresh-token").send({ client: "desktop", refresh_token: token });

  it("the desktop app needs desktop access, told only after the right password; the website does not", async () => {
    const email = await signupAndVerify(app);
    expectEnvelope(await desktopSignin(email, "wrong password here"), 401, "INVALID_CREDENTIALS");
    expectEnvelope(await desktopSignin(email), 403, "DESKTOP_ACCESS_REQUIRED");
    expectEnvelope(await request(app).post("/api/auth/signin").send({ email, password: PASSWORD }), 200);
  });

  it("records the app's platform and version on the session", async () => {
    const email = await desktopUser();
    const data = expectEnvelope(await desktopSignin(email), 200);
    const session = await db.UserSession.findOne({ where: { uuid: jwt.decode(data.access_token, { json: true })!.sid } });
    expect(session!.get("client_platform")).toBe("linux");
    expect(session!.get("client_version")).toBe("4.1.0");
    expect(session!.get("device_name")).toBe("QA-PC-07");
  });

  it("signs a permit for the desktop app only, verifiable with the public key", async () => {
    const envs = require("../src/utils/envConfig").default;
    const permits = require("../src/services/permitService");
    const { generateKeyPairSync, verify } = require("crypto");
    const pair = generateKeyPairSync("ed25519");
    const saved = envs.PERMIT_PRIVATE_KEY;
    envs.PERMIT_PRIVATE_KEY = pair.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
    permits.resetPermitKeyForTests();
    try {
      const email = await desktopUser();
      const data = expectSession(expectEnvelope(await desktopSignin(email), 200), true, true);
      const [body, signature] = data.permit.split(".");
      expect(verify(null, Buffer.from(body), pair.publicKey, Buffer.from(signature, "base64url"))).toBe(true);
      const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
      const claims = jwt.decode(data.access_token, { json: true })!;
      expect(payload).toMatchObject({ v: 1, typ: "mobpilot-permit", sub: claims.sub, sid: claims.sid, email, must_change_password: false });
      expect(payload.offline_until - payload.iat).toBe(7 * 86_400_000);
      expect(permits.permitPublicKey()).toBe(pair.publicKey.export({ format: "der", type: "spki" }).toString("base64"));
      // The permit is not a credential: it opens no API route.
      expectEnvelope(await request(app).get("/api/user/self").set(bearer(data.permit)), 401, "UNAUTHENTICATED");
      // The website gets no permit.
      const web = expectEnvelope(await request(app).post("/api/auth/signin").send({ email, password: PASSWORD }), 200);
      expect(web.permit).toBeUndefined();
      const refreshed = expectEnvelope(await desktopRefresh(data.refresh_token), 200);
      expect(typeof refreshed.permit).toBe("string");
      expect(refreshed.must_change_password).toBe(false);
    } finally {
      envs.PERMIT_PRIVATE_KEY = saved;
      permits.resetPermitKeyForTests();
    }
  });

  it("a permit key that is not Ed25519 stops the server at start-up without printing it", () => {
    const envs = require("../src/utils/envConfig").default;
    const permits = require("../src/services/permitService");
    const { generateKeyPairSync } = require("crypto");
    const saved = envs.PERMIT_PRIVATE_KEY;
    const rsa = generateKeyPairSync("rsa", { modulusLength: 1024 }).privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
    try {
      for (const value of [rsa, "bm90IGEga2V5"]) {
        envs.PERMIT_PRIVATE_KEY = value;
        permits.resetPermitKeyForTests();
        let message = "";
        try {
          permits.assertPermitKey();
        } catch (error: any) {
          message = error.message;
        }
        expect(message).toMatch(/PERMIT_PRIVATE_KEY/);
        expect(message).not.toContain(value);
      }
    } finally {
      envs.PERMIT_PRIVATE_KEY = saved;
      permits.resetPermitKeyForTests();
    }
  });

  it("SIGNUP_MODE=invite_only closes sign-up with SIGNUP_NOT_ALLOWED and sends nothing", async () => {
    const envs = require("../src/utils/envConfig").default;
    envs.SIGNUP_MODE = "invite_only";
    try {
      const email = uniqueEmail("closed");
      expectEnvelope(await signup(app, email), 403, "SIGNUP_NOT_ALLOWED");
      await settle();
      expect(mailsTo(email)).toHaveLength(0);
      expect(await db.User.count({ where: { email_normalized: email } })).toBe(0);
    } finally {
      envs.SIGNUP_MODE = "open";
    }
  });

  it("a desktop refresh whose answer was lost can be repeated within 60 s, and only the newest token works", async () => {
    const email = await desktopUser();
    const first = expectEnvelope(await desktopSignin(email), 200).refresh_token;
    const lost = expectEnvelope(await desktopRefresh(first), 200).refresh_token;
    clock.advance(30_000);
    const recovered = expectEnvelope(await desktopRefresh(first), 200).refresh_token;
    expect(recovered).not.toBe(lost);
    expectEnvelope(await desktopRefresh(lost), 401, "UNAUTHENTICATED");
    const next = expectEnvelope(await desktopRefresh(recovered), 200).refresh_token;
    // Once the newer token was used, the old one is reuse: the whole session ends.
    expectEnvelope(await desktopRefresh(first), 401, "UNAUTHENTICATED");
    expectEnvelope(await desktopRefresh(next), 401, "UNAUTHENTICATED");
  });

  it("after 60 s, repeating a used desktop token is treated as theft", async () => {
    const email = await desktopUser();
    const first = expectEnvelope(await desktopSignin(email), 200).refresh_token;
    const second = expectEnvelope(await desktopRefresh(first), 200).refresh_token;
    clock.advance(61_000);
    expectEnvelope(await desktopRefresh(first), 401, "UNAUTHENTICATED");
    expectEnvelope(await desktopRefresh(second), 401, "UNAUTHENTICATED");
  });

  it("the change-password route answers 401 without a session and checks the body", async () => {
    expectEnvelope(await request(app).post("/api/auth/change-password").send({ current_password: "a", new_password: "b" }), 401, "UNAUTHENTICATED");
    const { accessToken } = await verifiedUser(app);
    expectEnvelope(await request(app).post("/api/auth/change-password").set(bearer(accessToken)).send({ new_password: "only one" }), 400, "VALIDATION_FAILED");
  });
});
