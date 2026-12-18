import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  PASSWORD, REFRESH_TOKEN, WEB, accessTokenLike, call, clearRateLimits, cookieLine, cookieValue, createUser, db, decodeJwt,
  envelope, expectSession, expectUser, get, keys, kidOf, login, mailsTo, newIp, post, readPermit, settle, signJwt, signup,
  tokenFrom, travel, uniqueEmail, userIdOf, waitForMail,
} from "./helpers";

const refreshWithCookie = (cookie: string, origin: string | null = WEB) =>
  post("/auth/refresh-token", undefined, { cookie: `mp_rt=${cookie}`, origin });
const self = (token: string) => get("/user/self", { token });
const NEW_PASSWORD = "a brand new long passphrase";

/** Sign-up, then the link from the email: the way a person verifies. */
const signupAndVerify = async (email = uniqueEmail()) => {
  envelope(await signup(email), 202);
  envelope(await post("/auth/verify-email", { token: tokenFrom(await waitForMail(email)) }), 200);
  return email;
};

describe("POST /api/auth/signup", () => {
  it("creates an account and emails a verification link", async () => {
    const email = uniqueEmail();
    expect(envelope(await signup(email), 202)).toEqual({ status: "accepted" });
    const mail = await waitForMail(email);
    expect(mail.Subject).toBe("Verify your email for MobPilot");
    expect(tokenFrom(mail)).toMatch(REFRESH_TOKEN);
    expect(mail.HTML).toContain(`${WEB}/verify-email#token`);
  });

  it("keeps the password only as a bcrypt hash in Supabase Auth, and the email normalised", async () => {
    const email = `  Mixed.Case.${Date.now()}@Example.TEST `;
    envelope(await signup(email), 202);
    const [user] = await db`
      select u.email, u.terms_version, a.encrypted_password, a.email as auth_email
        from users u join auth.users a on a.id = u.auth_user_id
       where u.email_normalized = ${email.trim().toLowerCase()}`;
    expect(user.email).toBe(email.trim());
    expect(user.auth_email).toBe(email.trim().toLowerCase());
    expect(user.encrypted_password).toMatch(/^\$2[aby]\$\d{2}\$/);
    expect(user.encrypted_password).not.toContain(PASSWORD);
    expect(user.terms_version).toBe("2026-11-draft");
    // No password column on the profile.
    const columns = await db`select column_name from information_schema.columns where table_schema = 'public' and table_name = 'users'`;
    expect(columns.map((c) => c.column_name)).not.toContain("password");
  });

  it("answers an existing email exactly like a new one and mails the owner instead (no enumeration)", async () => {
    const email = await signupAndVerify();
    const before = (await mailsTo(email)).length;
    expect(envelope(await signup(email), 202)).toEqual({ status: "accepted" });
    expect((await waitForMail(email, before)).Subject).toBe("You already have a MobPilot account");
  });

  it("sends the \"account exists\" email at most once per 15 minutes", async () => {
    const email = await signupAndVerify();
    envelope(await signup(email), 202);
    await waitForMail(email, 1);
    const count = (await mailsTo(email)).length;
    envelope(await signup(email), 202);
    await settle();
    expect(await mailsTo(email)).toHaveLength(count);
    await travel(await userIdOf(email), 16 * 60);
    envelope(await signup(email), 202);
    await waitForMail(email, count);
  });

  it("someone who registered your email first cannot keep it: signing up sends a set-password link", async () => {
    const email = uniqueEmail("victim");
    envelope(await signup(email, { password: "attacker chosen password" }), 202);
    await waitForMail(email);
    envelope(await signup(email, { first_name: "Real" }), 202);
    const mail = await waitForMail(email, 1);
    expect(mail.Subject).toBe("Finish setting up your MobPilot account");
    expect(mail.HTML).toContain("/reset-password#token");
    envelope(await post("/auth/reset-password", { token: tokenFrom(mail), password: PASSWORD }), 200);
    envelope(await post("/auth/signin", { email, password: "attacker chosen password" }), 401, "INVALID_CREDENTIALS");
    const owner = await login(email);
    expect(expectUser(envelope(await self(owner.accessToken), 200), { self: true }).email_verified).toBe(true);
  });

  it.each([
    ["a short password", { password: "short" }, "password"],
    ["a password with the email in it", {}, "password"],
    ["a common password", { password: "password1234" }, "password"],
    ["a password over 72 bytes", { password: "é".repeat(40) }, "password"],
    ["no terms", { accept_terms: false }, "accept_terms"],
    ["a bad email", { email: "not-an-email" }, "email"],
    ["no first name", { first_name: "" }, "first_name"],
  ])("rejects %s with 400 VALIDATION_FAILED", async (label, override, field) => {
    const email = uniqueEmail();
    const body: Record<string, unknown> = { ...override };
    if (label === "a password with the email in it") body.password = `xx${email}xx`;
    const data = envelope(await signup(email, body), 400, "VALIDATION_FAILED");
    // deno-lint-ignore no-explicit-any
    expect(data.errors.map((e: any) => e.field)).toContain(field);
  });

  it("accepts an 8-character password and rejects a 7-character one", async () => {
    const data = envelope(await signup(uniqueEmail(), { password: "k7#mQ2v" }), 400, "VALIDATION_FAILED");
    expect(data.errors).toEqual(expect.arrayContaining([expect.objectContaining({ field: "password", message: "Use at least 8 characters" })]));
    envelope(await signup(uniqueEmail(), { password: "k7#mQ2vz" }), 202);
  });

  it("rejects common 8-character passwords", async () => {
    const data = envelope(await signup(uniqueEmail(), { password: "12345678" }), 400, "VALIDATION_FAILED");
    // deno-lint-ignore no-explicit-any
    expect(data.errors.map((e: any) => e.field)).toContain("password");
  });

  it("reports every invalid field in one answer (terms and password together)", async () => {
    const data = envelope(await signup(uniqueEmail(), { password: "short", accept_terms: false }), 400, "VALIDATION_FAILED");
    // deno-lint-ignore no-explicit-any
    expect(data.errors.map((e: any) => e.field).sort()).toEqual(["accept_terms", "password"]);
  });

  it("rejects fields the action does not take, malformed JSON and other content types, without a 500", async () => {
    envelope(await signup(uniqueEmail(), { role: "admin" }), 400, "UNEXPECTED_FIELDS");
    envelope(await call("POST", "/auth/signup", { rawBody: "{oops" }), 400, "MALFORMED_BODY");
    const form = await call("POST", "/auth/signup", { rawBody: "email=a@example.test", contentType: "application/x-www-form-urlencoded" });
    expect(form.status).toBeGreaterThanOrEqual(400);
    expect(form.status).toBeLessThan(500);
  });

  it("refuses a body over 1 MB with 413, whatever its type, and quickly", async () => {
    const big = JSON.stringify({ first_name: "x".repeat(1_100_000) });
    const started = Date.now();
    envelope(await call("POST", "/auth/signup", { rawBody: big }), 413, "PAYLOAD_TOO_LARGE");
    envelope(await call("POST", "/auth/signup", { rawBody: big, contentType: "text/plain" }), 413, "PAYLOAD_TOO_LARGE");
    expect(Date.now() - started).toBeLessThan(10_000);
    // Just under the limit still reaches validation.
    envelope(await call("POST", "/auth/signup", { rawBody: JSON.stringify({ first_name: "x".repeat(900_000) }) }), 400, "VALIDATION_FAILED");
  });

  it("leaves no half-made account when the same email signs up twice at once", async () => {
    const email = uniqueEmail("race");
    const results = await Promise.all([signup(email), signup(email), signup(email), signup(email)]);
    for (const r of results) envelope(r, 202);
    const [{ count }] = await db`select count(*)::int as count from users where email_normalized = ${email}`;
    const [{ auth }] = await db`select count(*)::int as auth from auth.users where email = ${email}`;
    expect(count).toBe(1);
    expect(auth).toBe(1);
  });
});

describe("email verification", () => {
  it("verifies once; the same link cannot be used again", async () => {
    const email = uniqueEmail();
    envelope(await signup(email), 202);
    const token = tokenFrom(await waitForMail(email));
    envelope(await post("/auth/verify-email", { token }), 200);
    envelope(await post("/auth/verify-email", { token }), 400, "LINK_INVALID");
  });

  it("verifying the email ends sessions opened before verification", async () => {
    const email = uniqueEmail();
    envelope(await signup(email), 202);
    const before = await login(email);
    envelope(await post("/auth/verify-email", { token: tokenFrom(await waitForMail(email)) }), 200);
    envelope(await self(before.accessToken), 401, "UNAUTHENTICATED");
  });

  it("rejects an expired link (24 hours)", async () => {
    const email = uniqueEmail();
    envelope(await signup(email), 202);
    const token = tokenFrom(await waitForMail(email));
    await travel(await userIdOf(email), 24 * 3600 + 60);
    envelope(await post("/auth/verify-email", { token }), 400, "LINK_INVALID");
  });

  it("resend respects the 60 s cooldown, and a new link invalidates the old one", async () => {
    const email = uniqueEmail();
    envelope(await signup(email), 202);
    const first = tokenFrom(await waitForMail(email));
    envelope(await post("/auth/resend-verification", { email }), 202);
    await settle();
    expect(await mailsTo(email)).toHaveLength(1);
    await travel(await userIdOf(email), 61);
    envelope(await post("/auth/resend-verification", { email }), 202);
    const second = tokenFrom(await waitForMail(email, 1));
    envelope(await post("/auth/verify-email", { token: first }), 400, "LINK_INVALID");
    envelope(await post("/auth/verify-email", { token: second }), 200);
  });

  it("resend for an unknown email looks identical and sends nothing", async () => {
    const email = uniqueEmail("ghost");
    expect(envelope(await post("/auth/resend-verification", { email }), 202)).toEqual({ status: "accepted" });
    await settle();
    expect(await mailsTo(email)).toHaveLength(0);
  });

  it("a made-up token is LINK_INVALID, not a 500", async () => {
    envelope(await post("/auth/verify-email", { token: "A".repeat(43) }), 400, "LINK_INVALID");
  });
});

describe("POST /api/auth/signin", () => {
  it("returns an access token and sets the refresh token as an httpOnly, Lax cookie on /api/auth for the website", async () => {
    const email = await signupAndVerify();
    const res = await post("/auth/signin", { email, password: PASSWORD });
    expectSession(envelope(res, 200), false);
    const line = cookieLine(res, "mp_rt")!;
    expect(line).toMatch(/HttpOnly/i);
    expect(line).toMatch(/SameSite=Lax/i);
    expect(line).toMatch(/Path=\/api\/auth/);
    // The local suite runs with COOKIE_SECURE=false; production refuses to start without Secure.
    expect(cookieValue(res, "mp_rt")).toMatch(REFRESH_TOKEN);
  });

  it("returns the refresh token in the body only for the desktop client, with the permit", async () => {
    const user = await createUser({ desktop: true });
    const res = await post("/auth/signin", { email: user.email, password: PASSWORD, client: "desktop", device_name: "Test PC" });
    expectSession(envelope(res, 200), true, true);
    expect(cookieValue(res, "mp_rt")).toBeUndefined();
  });

  it("lets an unverified person sign in on the website, reporting email_verified=false", async () => {
    const email = uniqueEmail();
    envelope(await signup(email), 202);
    expect(expectSession(envelope(await post("/auth/signin", { email, password: PASSWORD }), 200), false).user.email_verified).toBe(false);
  });

  it("gives the same 401 for a wrong password and an unknown email (no enumeration)", async () => {
    const email = await signupAndVerify();
    const wrong = await post("/auth/signin", { email, password: "wrong password here" });
    const unknown = await post("/auth/signin", { email: uniqueEmail("ghost"), password: "wrong password here" });
    envelope(wrong, 401, "INVALID_CREDENTIALS");
    envelope(unknown, 401, "INVALID_CREDENTIALS");
    expect(wrong.body.meta.message).toBe(unknown.body.meta.message);
  });

  it("pauses sign-in from one address after 10 failures, even for the right password, then resumes after 15 minutes", async () => {
    const email = await signupAndVerify();
    const ip = newIp();
    for (let i = 0; i < 10; i++) envelope(await post("/auth/signin", { email, password: "wrong password here" }, { ip }), 401);
    await clearRateLimits();
    envelope(await post("/auth/signin", { email, password: PASSWORD }, { ip }), 401, "INVALID_CREDENTIALS");
    await travel(await userIdOf(email), 16 * 60);
    await login(email, { ip });
  });

  it("failures from an attacker's address do not lock the real person out from their own network", async () => {
    const email = await signupAndVerify();
    const attacker = newIp();
    for (let i = 0; i < 10; i++) envelope(await post("/auth/signin", { email, password: "wrong password here" }, { ip: attacker }), 401);
    await clearRateLimits();
    envelope(await post("/auth/signin", { email, password: PASSWORD }, { ip: attacker }), 401, "INVALID_CREDENTIALS");
    await login(email, { ip: newIp() });
  });

  it("guessing spread over many addresses hits the account-wide ceiling (50 per 15 minutes)", async () => {
    const email = await signupAndVerify();
    for (let i = 0; i < 50; i++) {
      if (i % 9 === 0) await clearRateLimits();
      envelope(await post("/auth/signin", { email, password: "wrong password here" }, { ip: newIp() }), 401);
    }
    await clearRateLimits();
    envelope(await post("/auth/signin", { email, password: PASSWORD }, { ip: newIp() }), 401, "INVALID_CREDENTIALS");
  });

  it("tells a suspended account so only after the right password (403 ACCOUNT_SUSPENDED)", async () => {
    const email = await signupAndVerify();
    await db`update users set is_suspended = true where email_normalized = ${email}`;
    envelope(await post("/auth/signin", { email, password: "wrong password here" }), 401, "INVALID_CREDENTIALS");
    envelope(await post("/auth/signin", { email, password: PASSWORD }), 403, "ACCOUNT_SUSPENDED");
  });

  it("refuses the admin panel client for a person without an admin role, after the right password only", async () => {
    const email = await signupAndVerify();
    envelope(await post("/auth/signin", { email, password: "wrong password here", client: "admin_web" }), 401, "INVALID_CREDENTIALS");
    envelope(await post("/auth/signin", { email, password: PASSWORD, client: "admin_web" }), 403, "ADMIN_ACCESS_REQUIRED");
  });
});

describe("GET /api/user/self (member authentication)", () => {
  it("requires a valid bearer token", async () => {
    envelope(await get("/user/self"), 401, "UNAUTHENTICATED");
    envelope(await self("garbage"), 401, "UNAUTHENTICATED");
  });

  it("returns the account in the documented shape", async () => {
    const email = await signupAndVerify();
    const me = expectUser(envelope(await self((await login(email)).accessToken), 200), { self: true });
    expect(me.organization).toBeNull();
    expect(me.last_organization_uuid).toBeNull();
    expect(me.email).toBe(email);
    expect(me.name).toBe("Test Person");
    expect(me.desktop_access).toBe("waiting");
  });

  it("refuses unsigned, wrongly signed, admin-audience, expired, other-issuer and wrong-type tokens", async () => {
    const email = await signupAndVerify();
    const { accessToken } = await login(email);
    expect(decodeJwt(accessToken)).toMatchObject({ iss: "mobpilot-api", aud: "mobpilot-member", typ: "access" });
    const now = Math.floor(Date.now() / 1000);
    const forged = [
      accessTokenLike(accessToken, {}, undefined, "none"),
      accessTokenLike(accessToken, {}, "another-secret-that-is-long-enough-0123456789"),
      accessTokenLike(accessToken, { aud: "mobpilot-admin" }),
      accessTokenLike(accessToken, { iat: now - 905, exp: now - 5 }),
      accessTokenLike(accessToken, { iss: "supabase" }),
      accessTokenLike(accessToken, { typ: "refresh" }),
      accessTokenLike(accessToken, { sub: "1" }),
      // A Supabase Auth style token signed with the same secret is still not a MobPilot token.
      signJwt({ sub: decodeJwt(accessToken).sub, role: "authenticated", aud: "authenticated", exp: now + 600 }),
    ];
    for (const token of forged) envelope(await self(token), 401, "UNAUTHENTICATED");
    // The untouched copy still works, so the refusals above are about the changes.
    envelope(await self(accessTokenLike(accessToken)), 200);
  });

  it("refuses a member token on admin routes", async () => {
    const email = await signupAndVerify();
    const { accessToken } = await login(email);
    envelope(await get("/admin/user-management/users", { token: accessToken }), 401, "UNAUTHENTICATED");
    envelope(await get("/admin/me", { token: accessToken }), 401, "UNAUTHENTICATED");
  });

  it("a suspended or deleted account loses access at once, not when the token expires", async () => {
    const a = await createUser();
    const b = await createUser();
    const sa = await login(a.email);
    const sb = await login(b.email);
    await db`update users set is_suspended = true where id = ${a.id}`;
    await db`update users set deleted_at = now(), is_active = false where id = ${b.id}`;
    envelope(await self(sa.accessToken), 403, "ACCOUNT_SUSPENDED");
    envelope(await self(sb.accessToken), 403, "ACCOUNT_DELETED");
  });
});

describe("refresh token rotation and sign-out", () => {
  it("needs an allowed Origin for the cookie channel (CSRF guard)", async () => {
    const email = await signupAndVerify();
    const { refreshToken } = await login(email);
    envelope(await refreshWithCookie(refreshToken, null), 403, "ORIGIN_NOT_ALLOWED");
    envelope(await refreshWithCookie(refreshToken, "https://evil.example"), 403, "ORIGIN_NOT_ALLOWED");
    expect(Object.keys(envelope(await refreshWithCookie(refreshToken), 200)).sort()).toEqual(["access_token", "expires_in", "token_type"]);
  });

  it("rotates the cookie on every refresh", async () => {
    const email = await signupAndVerify();
    const { refreshToken } = await login(email);
    const first = await refreshWithCookie(refreshToken);
    envelope(first, 200);
    const next = cookieValue(first, "mp_rt")!;
    expect(next).toMatch(REFRESH_TOKEN);
    expect(next).not.toBe(refreshToken);
    envelope(await refreshWithCookie(next), 200);
  });

  it("treats reuse of a rotated refresh token as theft and ends the whole session", async () => {
    const email = await signupAndVerify();
    const { refreshToken, accessToken } = await login(email);
    const rotated = cookieValue(await refreshWithCookie(refreshToken), "mp_rt")!;
    await travel(await userIdOf(email), 6);
    envelope(await refreshWithCookie(refreshToken), 401, "UNAUTHENTICATED");
    envelope(await refreshWithCookie(rotated), 401, "UNAUTHENTICATED");
    envelope(await self(accessToken), 401, "UNAUTHENTICATED");
  });

  it("two tabs refreshing at once (within 5 s, successor unused) do not end the session", async () => {
    const email = await signupAndVerify();
    const { refreshToken } = await login(email);
    const rotated = cookieValue(await refreshWithCookie(refreshToken), "mp_rt")!;
    envelope(await refreshWithCookie(refreshToken), 401, "UNAUTHENTICATED");
    envelope(await refreshWithCookie(rotated), 200);
  });

  it("the desktop channel uses the body and cannot be refreshed through the cookie", async () => {
    const user = await createUser({ desktop: true });
    const token = (await login(user.email, { client: "desktop" })).refreshToken;
    const viaBody = await post("/auth/refresh-token", { refresh_token: token });
    expect(envelope(viaBody, 200).refresh_token).toMatch(REFRESH_TOKEN);
    envelope(await refreshWithCookie(viaBody.body.data.refresh_token), 401, "UNAUTHENTICATED");
  });

  it("web_bff gets the refresh token in the body and rotates it there, with no Origin", async () => {
    const email = await signupAndVerify();
    const signin = await post("/auth/signin", { email, password: PASSWORD, client: "web_bff" });
    const first = expectSession(envelope(signin, 200), true).refresh_token;
    expect(cookieValue(signin, "mp_rt")).toBeUndefined();
    const [session] = await db`select client from user_sessions where uuid = ${decodeJwt(signin.body.data.access_token).sid}`;
    expect(session.client).toBe("web_bff");
    const rotated = await post("/auth/refresh-token", { refresh_token: first, client: "web_bff" });
    const second = envelope(rotated, 200).refresh_token;
    expect(second).toMatch(REFRESH_TOKEN);
    expect(cookieValue(rotated, "mp_rt")).toBeUndefined();
    envelope(await post("/auth/logout", { refresh_token: second, client: "web_bff" }), 200);
    envelope(await post("/auth/refresh-token", { refresh_token: second, client: "web_bff" }), 401, "UNAUTHENTICATED");
  });

  it("the session pins its client: a web_bff token presented as desktop, or through the cookie, is refused", async () => {
    const email = await signupAndVerify();
    const asDesktop = (await login(email, { client: "web_bff" })).refreshToken;
    envelope(await post("/auth/refresh-token", { refresh_token: asDesktop }), 401, "UNAUTHENTICATED");
    const viaCookie = (await login(email, { client: "web_bff" })).refreshToken;
    envelope(await refreshWithCookie(viaCookie), 401, "UNAUTHENTICATED");
  });

  it("refuses a client name without a refresh token, and an unknown body client", async () => {
    envelope(await post("/auth/refresh-token", { client: "web_bff" }, { origin: WEB }), 400, "VALIDATION_FAILED");
    envelope(await post("/auth/refresh-token", { refresh_token: "x".repeat(43), client: "web" }), 400, "VALIDATION_FAILED");
  });

  it("sign-out ends the session on the server, not just the cookie", async () => {
    const email = await signupAndVerify();
    const { refreshToken, accessToken } = await login(email);
    const out = await post("/auth/logout", undefined, { origin: WEB, cookie: `mp_rt=${refreshToken}` });
    envelope(out, 200);
    expect(cookieValue(out, "mp_rt")).toBe("");
    envelope(await self(accessToken), 401, "UNAUTHENTICATED");
    envelope(await refreshWithCookie(refreshToken), 401, "UNAUTHENTICATED");
  });

  it("sign-out needs no access token and can be repeated", async () => {
    const email = await signupAndVerify();
    const { refreshToken } = await login(email);
    envelope(await post("/auth/logout", undefined, { origin: WEB, cookie: `mp_rt=${refreshToken}` }), 200);
    envelope(await post("/auth/logout", undefined, { origin: WEB, cookie: `mp_rt=${refreshToken}` }), 200);
    envelope(await refreshWithCookie(refreshToken), 401, "UNAUTHENTICATED");
  });

  it("\"sign out of all devices\" ends every session of that person only", async () => {
    const email = await signupAndVerify();
    const a = await login(email);
    const b = await login(email);
    const other = await login(await signupAndVerify());
    expect(envelope(await post("/auth/logout-all", undefined, { token: a.accessToken }), 200).sessions).toBeGreaterThanOrEqual(2);
    envelope(await self(b.accessToken), 401, "UNAUTHENTICATED");
    envelope(await refreshWithCookie(b.refreshToken), 401, "UNAUTHENTICATED");
    envelope(await self(other.accessToken), 200);
  });
});

describe("password reset", () => {
  it("unknown email: the same 202, and no email", async () => {
    const email = uniqueEmail("ghost");
    expect(envelope(await post("/auth/forgot-password", { email }), 202)).toEqual({ status: "accepted" });
    await settle();
    expect(await mailsTo(email)).toHaveLength(0);
  });

  it("sets the new password, ends every session, tells the person and works once", async () => {
    const email = await signupAndVerify();
    const session = await login(email);
    const before = (await mailsTo(email)).length;
    envelope(await post("/auth/forgot-password", { email }), 202);
    const token = tokenFrom(await waitForMail(email, before));
    envelope(await post("/auth/reset-password", { token, password: NEW_PASSWORD }), 200);
    expect((await waitForMail(email, before + 1)).Subject).toMatch(/password/i);
    envelope(await self(session.accessToken), 401, "UNAUTHENTICATED");
    envelope(await post("/auth/reset-password", { token, password: "yet another long passphrase" }), 400, "LINK_INVALID");
    await login(email, { password: NEW_PASSWORD });
    envelope(await post("/auth/signin", { email, password: PASSWORD }), 401, "INVALID_CREDENTIALS");
  });

  it("expires after 60 minutes", async () => {
    const email = await signupAndVerify();
    envelope(await post("/auth/forgot-password", { email }), 202);
    const token = tokenFrom(await waitForMail(email, 1));
    await travel(await userIdOf(email), 61 * 60);
    envelope(await post("/auth/reset-password", { token, password: NEW_PASSWORD }), 400, "LINK_INVALID");
  });

  it("a weak new password is refused and the link stays usable", async () => {
    const email = await signupAndVerify();
    envelope(await post("/auth/forgot-password", { email }), 202);
    const token = tokenFrom(await waitForMail(email, 1));
    envelope(await post("/auth/reset-password", { token, password: "short" }), 400, "VALIDATION_FAILED");
    envelope(await post("/auth/reset-password", { token, password: `${email}-long-enough` }), 400, "VALIDATION_FAILED");
    envelope(await post("/auth/reset-password", { token, password: NEW_PASSWORD }), 200);
  });

  it("clears a sign-in pause", async () => {
    const email = await signupAndVerify();
    const ip = newIp();
    for (let i = 0; i < 10; i++) envelope(await post("/auth/signin", { email, password: "wrong password here" }, { ip }), 401);
    await clearRateLimits();
    envelope(await post("/auth/forgot-password", { email }), 202);
    const token = tokenFrom(await waitForMail(email, 1));
    envelope(await post("/auth/reset-password", { token, password: NEW_PASSWORD }), 200);
    await login(email, { password: NEW_PASSWORD, ip });
  });

  it("a verify-email link cannot reset a password, and a reset link cannot verify", async () => {
    const email = uniqueEmail();
    envelope(await signup(email), 202);
    const verifyToken = tokenFrom(await waitForMail(email));
    envelope(await post("/auth/reset-password", { token: verifyToken, password: NEW_PASSWORD }), 400, "LINK_INVALID");
    await travel(await userIdOf(email), 61);
    envelope(await post("/auth/forgot-password", { email }), 202);
    const resetToken = tokenFrom(await waitForMail(email, 1));
    envelope(await post("/auth/verify-email", { token: resetToken }), 400, "LINK_INVALID");
  });
});

describe("change password", () => {
  it("answers 401 without a session and checks the body", async () => {
    envelope(await post("/auth/change-password", { current_password: "a", new_password: "b" }), 401, "UNAUTHENTICATED");
    const user = await createUser();
    const { accessToken } = await login(user.email);
    envelope(await post("/auth/change-password", { new_password: "only one" }, { token: accessToken }), 400, "VALIDATION_FAILED");
  });

  it("needs the current password, then ends the other sessions and keeps this one", async () => {
    const user = await createUser();
    const here = await login(user.email);
    const elsewhere = await login(user.email);
    envelope(await post("/auth/change-password", { current_password: "wrong password here", new_password: NEW_PASSWORD }, { token: here.accessToken }), 400, "INVALID_CURRENT_PASSWORD");
    envelope(await post("/auth/change-password", { current_password: PASSWORD, new_password: NEW_PASSWORD }, { token: here.accessToken }), 200);
    envelope(await self(here.accessToken), 200);
    envelope(await self(elsewhere.accessToken), 401, "UNAUTHENTICATED");
    await login(user.email, { password: NEW_PASSWORD });
  });
});

describe("platform behaviour", () => {
  it("health check", async () => {
    expect(envelope(await get("/health"), 200)).toMatchObject({ status: "OK", environment: "test" });
  });

  // CORS is checked in the function's unit tests (tests/app_test.ts): locally, the gateway in front
  // of Edge Functions answers every preflight with "*" before the function sees it.

  it("unknown routes answer with the standard envelope", async () => {
    envelope(await get("/nope"), 404, "NOT_FOUND");
  });

  it("sends the security headers on every answer", async () => {
    const res = await get("/health");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("writes a hash-chained audit trail without secrets, whose hashes can be recomputed", async () => {
    const [{ last }] = await db`select coalesce(max(id), 0)::text as last from audit_logs`;
    const email = await signupAndVerify();
    const { refreshToken } = await login(email);
    const rows = await db`select * from audit_logs where chain_key = 'platform' order by id`;
    for (let i = 1; i < rows.length; i++) expect(rows[i].prev_hash).toBe(rows[i - 1].hash);
    // A row's hash: SHA-256 of the JSON array of its fields, object keys sorted (services/audit.ts).
    const sorted = (v: unknown): unknown =>
      Array.isArray(v) ? v.map(sorted)
      : v && typeof v === "object" && !(v instanceof Date) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted((v as Record<string, unknown>)[k])]))
      : v;
    const fresh = rows.filter((r) => BigInt(r.id) > BigInt(last));
    expect(fresh.length).toBeGreaterThanOrEqual(3);
    for (const r of fresh) {
      expect(typeof r.details, `details of ${r.action}`).toBe("object");
      expect(Array.isArray(r.details)).toBe(false);
      const fields = [r.uuid, r.chain_key, r.actor_type, r.actor_user_uuid, r.action, r.target_type, r.target_uuid, r.organization_uuid,
        r.ip, r.details, new Date(r.created_at).toISOString(), r.prev_hash];
      expect(createHash("sha256").update(JSON.stringify(sorted(fields))).digest("hex"), `hash of ${r.action}`).toBe(r.hash);
    }
    const text = JSON.stringify(rows);
    expect(text).not.toContain(PASSWORD);
    expect(text).not.toContain(refreshToken);
    expect(text).not.toMatch(/#token=/);
    const [user] = await db`select uuid from users where email_normalized = ${email}`;
    const actions = rows.filter((r) => r.target_uuid === user.uuid).map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(["user.signup", "user.email_verified"]));
    expect(rows.some((r) => r.action === "user.login" && r.actor_user_uuid === user.uuid)).toBe(true);
  });

  it("the audit trail cannot be changed or deleted", async () => {
    await expect(db`update audit_logs set action = 'x' where id = (select max(id) from audit_logs)`).rejects.toThrow();
    await expect(db`delete from audit_logs where id = (select max(id) from audit_logs)`).rejects.toThrow();
  });

  it("answers only calls that come through the website: a direct call gets the plain 404 and changes nothing", async () => {
    const email = await signupAndVerify();
    const before = await db`select count(*)::int as n from user_sessions where user_id = ${await userIdOf(email)}`;
    for (const headers of [{}, { "x-mobpilot-proxy": "not-the-secret", "x-vercel-forwarded-for": "203.0.113.77" }, { "cf-connecting-ip": "203.0.113.78" }]) {
      envelope(await call("POST", "/auth/signin", { direct: true, body: { email, password: PASSWORD }, headers }), 404, "NOT_FOUND");
    }
    envelope(await call("GET", "/user/self", { direct: true }), 404, "NOT_FOUND");
    envelope(await call("GET", "/app/downloads", { direct: true }), 404, "NOT_FOUND");
    const after = await db`select count(*)::int as n from user_sessions where user_id = ${await userIdOf(email)}`;
    expect(after[0].n).toBe(before[0].n);
    // The health check and the scheduler's route stay reachable without it.
    envelope(await call("GET", "/health", { direct: true }), 200);
    envelope(await call("GET", "/internal/cleanup", { direct: true }), 401, "UNAUTHENTICATED");
    // Through the website, the visitor's address is the one the website names.
    const forwarded = newIp();
    await login(email, { ip: forwarded });
    const sessions = await db`select ip from user_sessions where user_id = ${await userIdOf(email)} order by id`;
    expect(sessions.map((s) => s.ip)).toContain(forwarded);
  });
});

describe("desktop app: access, the permit and lost refresh answers", () => {
  const desktopSignin = (email: string, password = PASSWORD) =>
    post("/auth/signin", { email, password, client: "desktop", device_name: "QA-PC-07", client_platform: "linux", client_version: "4.1.0" });
  const desktopRefresh = (token: string) => post("/auth/refresh-token", { client: "desktop", refresh_token: token });

  it("the desktop app needs desktop access, told only after the right password; the website does not", async () => {
    const email = await signupAndVerify();
    envelope(await desktopSignin(email, "wrong password here"), 401, "INVALID_CREDENTIALS");
    envelope(await desktopSignin(email), 403, "DESKTOP_ACCESS_REQUIRED");
    envelope(await post("/auth/signin", { email, password: PASSWORD }), 200);
  });

  it("records the app's platform and version on the session", async () => {
    const user = await createUser({ desktop: true });
    const data = envelope(await desktopSignin(user.email), 200);
    const [session] = await db`select client_platform, client_version, device_name from user_sessions where uuid = ${decodeJwt(data.access_token).sid}`;
    expect(session).toEqual({ client_platform: "linux", client_version: "4.1.0", device_name: "QA-PC-07" });
  });

  it("signs a permit for the desktop app only, verifiable with the public key", async () => {
    const user = await createUser({ desktop: true });
    const data = expectSession(envelope(await desktopSignin(user.email), 200), true, true);
    const { ok, payload } = readPermit(data.permit);
    expect(ok).toBe(true);
    const claims = decodeJwt(data.access_token);
    expect(payload).toMatchObject({
      v: 1, typ: "mobpilot-permit", kid: kidOf(keys.permit.public), sub: claims.sub, sid: claims.sid, email: user.email,
      must_change_password: false,
    });
    expect(payload.offline_until - payload.iat).toBe(7 * 86_400_000);
    // The permit is not a credential: it opens no route.
    envelope(await self(data.permit), 401, "UNAUTHENTICATED");
    // The website gets no permit.
    expect(envelope(await post("/auth/signin", { email: user.email, password: PASSWORD }), 200).permit).toBeUndefined();
    const refreshed = envelope(await desktopRefresh(data.refresh_token), 200);
    expect(readPermit(refreshed.permit).ok).toBe(true);
    expect(refreshed.must_change_password).toBe(false);
  });

  it("a desktop refresh whose answer was lost can be repeated within 60 s, and only the newest token works", async () => {
    const user = await createUser({ desktop: true });
    const first = envelope(await desktopSignin(user.email), 200).refresh_token;
    const lost = envelope(await desktopRefresh(first), 200).refresh_token;
    await travel(user.id, 30);
    const recovered = envelope(await desktopRefresh(first), 200).refresh_token;
    expect(recovered).not.toBe(lost);
    envelope(await desktopRefresh(lost), 401, "UNAUTHENTICATED");
    const next = envelope(await desktopRefresh(recovered), 200).refresh_token;
    // Once the newer token was used, the old one is reuse: the whole session ends.
    envelope(await desktopRefresh(first), 401, "UNAUTHENTICATED");
    envelope(await desktopRefresh(next), 401, "UNAUTHENTICATED");
  });

  it("after 60 s, repeating a used desktop token is treated as theft", async () => {
    const user = await createUser({ desktop: true });
    const first = envelope(await desktopSignin(user.email), 200).refresh_token;
    const second = envelope(await desktopRefresh(first), 200).refresh_token;
    await travel(user.id, 61);
    envelope(await desktopRefresh(first), 401, "UNAUTHENTICATED");
    envelope(await desktopRefresh(second), 401, "UNAUTHENTICATED");
  });

  it("taking desktop access away ends the desktop session at its next request", async () => {
    const user = await createUser({ desktop: true });
    const data = envelope(await desktopSignin(user.email), 200);
    await db`update users set desktop_access = false where id = ${user.id}`;
    envelope(await self(data.access_token), 403, "DESKTOP_ACCESS_REQUIRED");
    const refresh = await desktopRefresh(data.refresh_token);
    expect(refresh.status).toBeGreaterThanOrEqual(401);
    expect(refresh.status).toBeLessThan(500);
  });
});
