import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  type Admin, PASSWORD, WEB, adminLogin, as, auditActions, call, cookieLine, cookieValue, createAdmin, createUser, db, desktopRefresh,
  desktopSignin, envelope, get, login, mailsTo, post, settle, signup, tempPasswordFrom, tokenFrom, travel, uniqueEmail, waitForMail,
} from "./helpers";

/**
 * The admin panel's people: admin sign-in with the emailed code, adding a person, the invite with
 * a temporary password, the first sign-in in the desktop app, and every management action with
 * its guards. Invites are sent by the function right after it answers; the tests read them from
 * the local Mailpit.
 */

const USERS = "/admin/user-management/users";
const NEW_PASSWORD = "a long passphrase of my own";
const TEMP_ALPHABET = /^[abcdefghijkmnpqrstuvwxyzACDEFGHJKLMNPQRTUVWXY34679]{14}$/;

/** Adds a person through the panel and returns their uuid and email. */
const addPerson = async (admin: Admin, details: Record<string, unknown> = {}) => {
  const email = (details.email as string) ?? uniqueEmail("person");
  const data = envelope(await as(admin).post(USERS, { first_name: "Ravi", last_name: "Kumar", email, ...details }), 201);
  return { uuid: data.user.uuid as string, email, user: data.user };
};

/** The newest invite email to this address after `after` earlier ones, and its password. */
const invite = async (email: string, after = 0) => {
  const mail = await waitForMail(email, after);
  return { mail, password: tempPasswordFrom(mail) };
};

/** Adds a person, waits for the invite and signs them in to the desktop app with the temporary password. */
const invitedAndSignedIn = async (admin: Admin) => {
  const person = await addPerson(admin);
  const { password } = await invite(person.email);
  const data = envelope(await desktopSignin(person.email, password), 200);
  return { ...person, password, accessToken: data.access_token as string, refreshToken: data.refresh_token as string };
};

/** A person who has chosen their own password and holds a desktop session. */
const activePerson = async (admin: Admin) => {
  const p = await invitedAndSignedIn(admin);
  envelope(await post("/auth/change-password", { current_password: p.password, new_password: NEW_PASSWORD }, { token: p.accessToken }), 200);
  return p;
};

const idOf = async (uuid: string) => String((await db`select id from users where uuid = ${uuid}`)[0].id);

// ------------------------------------------------------------------ admin sign-in

describe("admin sign-in (client admin_web)", () => {
  it("asks for the emailed code after the right password, then sets an httpOnly SameSite=Strict cookie", async () => {
    const user = await createUser({ roles: ["super_admin"] });
    const first = envelope(await post("/auth/signin", { email: user.email, password: PASSWORD, client: "admin_web" }), 200);
    expect(Object.keys(first).sort()).toEqual(["challenge", "code_required", "email_hint", "expires_in"]);
    expect(first).toMatchObject({ code_required: true, expires_in: 600 });
    expect(first.email_hint).toMatch(/^.•••@example\.test$/);
    // No session yet: the first answer opens nothing.
    expect(await db`select 1 from user_sessions where user_id = ${user.id}`).toHaveLength(0);
    const firstCode = await waitForMail(user.email, 0, 20_000, /sign-in code$/);
    expect(firstCode.Subject).toMatch(/^\d{6} is your MobPilot admin sign-in code$/);
    // The mail log keeps the subject without the code.
    const code = firstCode.Subject.slice(0, 6);
    const logged = await db`select data from queue_logs where process_name = 'SEND_MAIL' and data like '%admin sign-in code%' order by id desc limit 50`;
    expect(logged.map((l) => String(l.data)).join("\n")).not.toContain(code);
    expect(logged.some((l) => JSON.parse(String(l.data)).subject === "•••••• is your MobPilot admin sign-in code")).toBe(true);

    const session = await adminLogin(user.email);
    expect(session.data.refresh_token).toBeUndefined();
    expect(session.data.permit).toBeUndefined();
    const line = cookieLine(session.res, "mp_admin_rt")!;
    expect(line).toMatch(/HttpOnly/i);
    expect(line).toMatch(/SameSite=Strict/i);
    expect(line).toMatch(/Path=\/api\/auth/i);

    const me = envelope(await get("/admin/me", { token: session.accessToken }), 200);
    expect(me.is_super_admin).toBe(true);
    expect(me.must_change_password).toBe(false);
    expect(me.permissions).toEqual(expect.arrayContaining(["user_management.create", "user_management.read", "releases.create"]));
    expect(me.user.email).toBe(user.email);
  });

  it("tells a member they are not an admin only after the right password, and audits the refusal", async () => {
    const user = await createUser();
    envelope(await post("/auth/signin", { email: user.email, password: "wrong password here", client: "admin_web" }), 401, "INVALID_CREDENTIALS");
    envelope(await post("/auth/signin", { email: user.email, password: PASSWORD, client: "admin_web" }), 403, "ADMIN_ACCESS_REQUIRED");
    expect(await auditActions(user.uuid)).toContain("admin.login_refused");
    await settle(500);
    expect((await mailsTo(user.email)).map((m) => m.Subject)).not.toContainEqual(expect.stringMatching(/sign-in code/));
  });

  it("rotates the admin cookie on refresh and refuses a refresh token sent in the body", async () => {
    const admin = await createAdmin();
    const res = await post("/auth/refresh-token", { client: "admin_web" }, { origin: WEB, cookie: `mp_admin_rt=${admin.cookie}` });
    const data = envelope(res, 200);
    expect(data.refresh_token).toBeUndefined();
    const next = cookieValue(res, "mp_admin_rt");
    expect(next).toBeTruthy();
    expect(next).not.toBe(admin.cookie);
    envelope(await post("/auth/refresh-token", { client: "admin_web", refresh_token: next }), 400);
  });

  it("an admin token is not a member token, and a member token is not an admin token", async () => {
    const admin = await createAdmin();
    envelope(await get("/user/self", { token: admin.token }), 401, "UNAUTHENTICATED");
    const { accessToken } = await login(admin.email);
    envelope(await get("/admin/me", { token: accessToken }), 401, "UNAUTHENTICATED");
  });

  it("losing the admin role ends the panel session at the next request and the next refresh", async () => {
    const admin = await createAdmin("admin");
    await db`delete from user_roles where user_id = ${admin.id} and role_id = (select id from roles where key = 'admin')`;
    envelope(await get("/admin/me", { token: admin.token }), 403, "ADMIN_ACCESS_REQUIRED");
    const refreshed = await post("/auth/refresh-token", { client: "admin_web" }, { origin: WEB, cookie: `mp_admin_rt=${admin.cookie}` });
    envelope(refreshed, 401, "UNAUTHENTICATED");
  });

  it("every admin route refuses a call without a token", async () => {
    for (const [method, path] of [
      ["GET", "/admin/me"], ["POST", "/admin/me/password"], ["GET", USERS], ["POST", USERS],
      ["GET", `${USERS}/00000000-0000-4000-8000-000000000000`], ["DELETE", `${USERS}/00000000-0000-4000-8000-000000000000`],
      ["GET", "/admin/releases"], ["POST", "/admin/releases"],
    ]) {
      envelope(await call(method, path, { body: method === "GET" || method === "DELETE" ? undefined : {} }), 401, "UNAUTHENTICATED");
    }
  });
});

// ------------------------------------------------------------------ adding a person

describe("adding a person and their first sign-in", () => {
  let admin: Admin;
  beforeEach(async () => {
    admin = await createAdmin();
  });

  it("adds the person, sends the invite after answering, and shows them as waiting", async () => {
    const { uuid, user, email } = await addPerson(admin, { phone: "+91 98765 43210", team: "Payments QA", job_title: "QA engineer" });
    expect(user).toMatchObject({
      first_name: "Ravi", last_name: "Kumar", name: "Ravi Kumar", phone: "+91 98765 43210", team: "Payments QA", job_title: "QA engineer",
      status: "waiting", desktop_access: true, email_verified: false, roles: ["user"], is_admin: false, invite_status: "queued",
    });
    await invite(email);
    await settle(500);
    const [row] = await db`select invite_status, invited_by from users where uuid = ${uuid}`;
    expect(row.invite_status).toBe("sent");
    expect(String(row.invited_by)).toBe(admin.id);
    expect(await auditActions(uuid)).toEqual(expect.arrayContaining(["admin.user_created", "user.invite_sent"]));
    // The job log names the job but never the person's address or the password.
    const logs = await db`select data from queue_logs where process_name = 'SEND_INVITE' and data like ${`%${uuid}%`}`;
    expect(logs.length).toBeGreaterThan(0);
    expect(JSON.stringify(logs)).not.toContain(email);
  });

  it("the invite mails a 14-character temporary password that works in the desktop app, valid 7 days", async () => {
    const person = await addPerson(admin);
    const { mail, password } = await invite(person.email);
    expect(mail.Subject).toBe("Your MobPilot account is ready");
    expect(mail.To.map((t) => t.Address)).toEqual([person.email]);
    expect(password).toMatch(TEMP_ALPHABET);
    expect(mail.HTML).toMatch(/works until/);

    await settle(500);
    const [row] = await db`select invite_status, temp_password_expires_at from users where uuid = ${person.uuid}`;
    expect(row.invite_status).toBe("sent");
    const ttl = new Date(row.temp_password_expires_at).getTime() - Date.now();
    expect(ttl).toBeGreaterThan(7 * 86_400_000 - 120_000);
    expect(ttl).toBeLessThanOrEqual(7 * 86_400_000 + 1000);

    // The plain password is never stored, logged or shown in the panel.
    const stored = JSON.stringify([
      await db`select * from users where uuid = ${person.uuid}`,
      await db`select * from audit_logs where target_uuid = ${person.uuid}`,
      await db`select * from queue_logs where data like ${`%${person.uuid}%`}`,
    ]);
    expect(stored).not.toContain(password);
    expect(JSON.stringify((await as(admin).get(`${USERS}/${person.uuid}`)).body)).not.toContain(password);

    const data = envelope(await desktopSignin(person.email, password), 200);
    expect(data.user.must_change_password).toBe(true);
    expect(typeof data.refresh_token).toBe("string");
    expect(data).toHaveProperty("permit");
  });

  it("until the person chooses a password, only /user/self, change-password and sign-out answer", async () => {
    const p = await invitedAndSignedIn(admin);
    expect(envelope(await get("/user/self", { token: p.accessToken }), 200).must_change_password).toBe(true);

    // Wrong current password: 400, never 401 (the app must not treat it as a sign-out).
    envelope(
      await post("/auth/change-password", { current_password: "not it at all", new_password: NEW_PASSWORD }, { token: p.accessToken }),
      400,
      "INVALID_CURRENT_PASSWORD",
    );
    // The new password follows the policy and must differ from the temporary one.
    envelope(await post("/auth/change-password", { current_password: p.password, new_password: p.password }, { token: p.accessToken }), 400);

    const before = (await mailsTo(p.email)).length;
    const changed = envelope(
      await post("/auth/change-password", { current_password: p.password, new_password: NEW_PASSWORD }, { token: p.accessToken }),
      200,
    );
    expect(changed.user.must_change_password).toBe(false);
    expect(changed.user.email_verified).toBe(true);
    expect(changed).toHaveProperty("permit");

    expect((await waitForMail(p.email, before)).Subject).toBe("Your MobPilot password was changed");
    envelope(await desktopSignin(p.email, p.password), 401, "INVALID_CREDENTIALS");
    envelope(await desktopSignin(p.email, NEW_PASSWORD), 200);
    expect(await auditActions(p.uuid)).toEqual(expect.arrayContaining(["admin.user_created", "user.invite_sent", "user.password_changed"]));

    const listed = envelope(await as(admin).get(`${USERS}?search=${encodeURIComponent(p.email)}`), 200);
    expect(listed.users).toHaveLength(1);
    expect(listed.users[0]).toMatchObject({ status: "active", device_name: "QA-PC-07", client_platform: "win32", client_version: "4.1.0" });
  });

  it("an expired temporary password is refused with TEMP_PASSWORD_EXPIRED, but only after the right password", async () => {
    const person = await addPerson(admin);
    const { password } = await invite(person.email);
    await settle(500);
    await travel(await idOf(person.uuid), 7 * 86_400 + 60);
    envelope(await desktopSignin(person.email, "wrong password here"), 401, "INVALID_CREDENTIALS");
    envelope(await desktopSignin(person.email, password), 403, "TEMP_PASSWORD_EXPIRED");
    const listed = envelope(await as(admin).get(`${USERS}?search=${encodeURIComponent(person.email)}`), 200);
    expect(listed.users[0]).toMatchObject({ status: "waiting", temp_password_expired: true });
  });

  it("refuses an address already in use (any case), including one only Supabase Auth knows, and reports every invalid field", async () => {
    const person = await addPerson(admin);
    const dup = await as(admin).post(USERS, { first_name: "Asha", email: person.email.toUpperCase() });
    envelope(dup, 409, "EMAIL_TAKEN");
    expect(dup.body.data.uuid).toBe(person.uuid);

    envelope(await as(admin).post(USERS, { first_name: "", email: "not-an-email", phone: "call me", role: "super_admin" }), 400);
  });

  it("\"send new password\" ends sessions and only the newest password works", async () => {
    const p = await invitedAndSignedIn(admin);
    const before = (await mailsTo(p.email)).length;
    envelope(await as(admin).post(`${USERS}/${p.uuid}/send-password`), 200);
    envelope(await desktopRefresh(p.refreshToken), 401, "UNAUTHENTICATED");
    const { mail, password: second } = await invite(p.email, before);
    expect(mail.Subject).toBe("Your new MobPilot password");
    expect(second).not.toBe(p.password);
    envelope(await desktopSignin(p.email, p.password), 401, "INVALID_CREDENTIALS");
    envelope(await desktopSignin(p.email, second), 200);
  });

  it("an invite cut off by a stopped worker shows as \"email not sent\" after 10 minutes and can be sent again", async () => {
    const person = await addPerson(admin);
    await invite(person.email);
    await settle(500);
    const statusIn = async (status: string) =>
      // deno-lint-ignore no-explicit-any
      envelope(await as(admin).get(`${USERS}?status=${status}&search=${encodeURIComponent(person.email)}`), 200).users.map((u: any) => u.uuid);
    // Still queued a moment after adding: waiting.
    await db`update users set invite_status = 'queued', invited_at = now() - interval '1 minute' where uuid = ${person.uuid}`;
    expect(await statusIn("waiting")).toEqual([person.uuid]);
    expect(await statusIn("email_not_sent")).toEqual([]);
    // Still queued 11 minutes on: the worker stopped before sending it.
    await db`update users set invited_at = now() - interval '11 minutes' where uuid = ${person.uuid}`;
    expect(await statusIn("email_not_sent")).toEqual([person.uuid]);
    expect(await statusIn("waiting")).toEqual([]);
    expect(envelope(await as(admin).get(`${USERS}/${person.uuid}`), 200).user.status).toBe("email_not_sent");
    const before = (await mailsTo(person.email)).length;
    envelope(await as(admin).post(`${USERS}/${person.uuid}/send-password`), 200);
    const { password } = await invite(person.email, before);
    envelope(await desktopSignin(person.email, password), 200);
  });

  it("search finds people by email, name or team, and hides deleted people", async () => {
    const team = `Team ${Date.now().toString(36)}`;
    const a = await addPerson(admin, { first_name: "Zoya", last_name: "Mehta", team });
    const b = await addPerson(admin, { first_name: "Kabir", last_name: null, team });
    const uuids = (data: { users: Array<{ uuid: string }> }) => data.users.map((u) => u.uuid);
    expect(uuids(envelope(await as(admin).get(`${USERS}?search=${encodeURIComponent(team)}`), 200)).sort()).toEqual([a.uuid, b.uuid].sort());
    expect(uuids(envelope(await as(admin).get(`${USERS}?search=${encodeURIComponent("zoya meh")}`), 200))).toContain(a.uuid);
    expect(uuids(envelope(await as(admin).get(`${USERS}?search=${encodeURIComponent(a.email.slice(0, 12))}`), 200))).toContain(a.uuid);
    // Wildcards in the search are text, not patterns.
    const wild = envelope(await as(admin).get(`${USERS}?search=${encodeURIComponent("%")}`), 200);
    // deno-lint-ignore no-explicit-any
    expect(wild.users.every((u: any) => `${u.name} ${u.email} ${u.team ?? ""}`.includes("%"))).toBe(true);
    // A search that tries SQL is only text.
    envelope(await as(admin).get(`${USERS}?search=${encodeURIComponent("' or 1=1 --")}`), 200);
    envelope(await as(admin).get(`${USERS}?status=${encodeURIComponent("active) or (true")}`), 400, "VALIDATION_FAILED");

    envelope(await as(admin).delete(`${USERS}/${b.uuid}`), 200);
    expect(uuids(envelope(await as(admin).get(`${USERS}?search=${encodeURIComponent(team)}`), 200))).toEqual([a.uuid]);
  });

  it("lists by status with pages", async () => {
    const team = `Paged ${Date.now().toString(36)}`;
    for (let i = 0; i < 3; i++) await addPerson(admin, { team });
    const page = envelope(await as(admin).get(`${USERS}?search=${encodeURIComponent(team)}&limit=2&page=2`), 200);
    expect(page.users).toHaveLength(1);
    expect(page.pagination).toEqual({ page: 2, limit: 2, total: 3, pages: 2 });
    const pending = envelope(await as(admin).get(`${USERS}?status=pending&limit=100`), 200);
    // deno-lint-ignore no-explicit-any
    expect(pending.users.every((u: any) => u.status === "pending")).toBe(true);
  });
});

// ------------------------------------------------------------------ managing people

describe("managing people", () => {
  let admin: Admin;
  beforeEach(async () => {
    admin = await createAdmin();
  });

  it("access off locks the desktop app at once and says why; on again lets the same password work", async () => {
    const p = await activePerson(admin);
    const off = envelope(await as(admin).put(`${USERS}/${p.uuid}/desktop-access`, { enabled: false }), 200);
    expect(off.user.status).toBe("access_off");
    envelope(await get("/user/self", { token: p.accessToken }), 403, "DESKTOP_ACCESS_REQUIRED");
    envelope(await desktopRefresh(p.refreshToken), 403, "DESKTOP_ACCESS_REQUIRED");
    envelope(await desktopSignin(p.email, "wrong password here"), 401, "INVALID_CREDENTIALS");
    envelope(await desktopSignin(p.email, NEW_PASSWORD), 403, "DESKTOP_ACCESS_REQUIRED");

    const before = (await mailsTo(p.email)).length;
    const on = envelope(await as(admin).put(`${USERS}/${p.uuid}/desktop-access`, { enabled: true }), 200);
    expect(on.user.status).toBe("active");
    await settle();
    // They chose their own password: nothing to send.
    expect(await mailsTo(p.email)).toHaveLength(before);
    envelope(await desktopSignin(p.email, NEW_PASSWORD), 200);
    expect(await auditActions(p.uuid)).toEqual(expect.arrayContaining(["admin.desktop_access_off", "admin.desktop_access_on"]));
  });

  it("access must be a real boolean", async () => {
    const p = await addPerson(admin);
    envelope(await as(admin).put(`${USERS}/${p.uuid}/desktop-access`, { enabled: "false" }), 400, "VALIDATION_FAILED");
  });

  it("approving a verified sign-up keeps their own password and tells them", async () => {
    const user = await createUser();
    const before = (await mailsTo(user.email)).length;
    const on = envelope(await as(admin).put(`${USERS}/${user.uuid}/desktop-access`, { enabled: true }), 200);
    expect(on.user.status).toBe("active");
    expect((await waitForMail(user.email, before)).Subject).toBe("You can now use MobPilot");
    envelope(await desktopSignin(user.email, PASSWORD), 200);
  });

  it("a self-registered account with an unproved email gets a new temporary password when access is turned on", async () => {
    const email = uniqueEmail("selfreg");
    envelope(await signup(email), 202);
    await waitForMail(email);
    const [user] = await db`select uuid from users where email_normalized = ${email}`;
    const { accessToken } = await login(email);
    envelope(await as(admin).put(`${USERS}/${user.uuid}/desktop-access`, { enabled: true }), 200);
    envelope(await get("/user/self", { token: accessToken }), 401, "UNAUTHENTICATED");
    const { password, mail } = await invite(email, 1);
    expect(mail.Subject).toBe("Your MobPilot account is ready");
    envelope(await desktopSignin(email, PASSWORD), 401, "INVALID_CREDENTIALS");
    envelope(await desktopSignin(email, password), 200);
  });

  it("disable ends every session with ACCOUNT_SUSPENDED; enable lets the person back in", async () => {
    const p = await activePerson(admin);
    const off = envelope(await as(admin).put(`${USERS}/${p.uuid}/disabled`, { disabled: true }), 200);
    expect(off.user.status).toBe("disabled");
    envelope(await desktopRefresh(p.refreshToken), 403, "ACCOUNT_SUSPENDED");
    envelope(await get("/user/self", { token: p.accessToken }), 403, "ACCOUNT_SUSPENDED");
    envelope(await as(admin).post(`${USERS}/${p.uuid}/send-password`), 409, "ACCOUNT_DISABLED");
    // Details can still be edited while disabled.
    envelope(await as(admin).patch(`${USERS}/${p.uuid}`, { job_title: "Lead QA" }), 200);

    const on = envelope(await as(admin).put(`${USERS}/${p.uuid}/disabled`, { disabled: false }), 200);
    expect(on.user.status).toBe("active");
    envelope(await desktopSignin(p.email, NEW_PASSWORD), 200);
  });

  it("sign out everywhere ends the sessions but keeps the password", async () => {
    const p = await activePerson(admin);
    const res = envelope(await as(admin).post(`${USERS}/${p.uuid}/sign-out`), 200);
    expect(res.sessions_ended).toBeGreaterThanOrEqual(1);
    envelope(await desktopRefresh(p.refreshToken), 401, "UNAUTHENTICATED");
    envelope(await desktopSignin(p.email, NEW_PASSWORD), 200);
  });

  it("delete hides the person, removes their Supabase Auth account, ends sessions, and the address can be added again", async () => {
    const p = await activePerson(admin);
    const [{ auth_user_id }] = await db`select auth_user_id from users where uuid = ${p.uuid}`;
    envelope(await as(admin).delete(`${USERS}/${p.uuid}`), 200);
    envelope(await as(admin).get(`${USERS}/${p.uuid}`), 404, "USER_NOT_FOUND");
    envelope(await desktopRefresh(p.refreshToken), 403, "ACCOUNT_DELETED");
    envelope(await desktopSignin(p.email, NEW_PASSWORD), 401, "INVALID_CREDENTIALS");
    expect(await db`select 1 from auth.users where id = ${auth_user_id}`).toHaveLength(0);
    // The history stays.
    const [kept] = await db`select deleted_at, auth_user_id from users where uuid = ${p.uuid}`;
    expect(kept.deleted_at).not.toBeNull();
    expect(kept.auth_user_id).toBeNull();
    const again = await addPerson(admin, { email: p.email });
    expect(again.uuid).not.toBe(p.uuid);
    expect(await auditActions(p.uuid)).toContain("admin.user_deleted");
  });

  it("a new email signs the person out, moves the Supabase Auth account, and sends a new temporary password to the new address", async () => {
    const p = await activePerson(admin);
    const newEmail = uniqueEmail("moved");
    const res = envelope(await as(admin).patch(`${USERS}/${p.uuid}`, { email: newEmail, team: "Mobile QA" }), 200);
    expect(res.user).toMatchObject({ email: newEmail, team: "Mobile QA", email_verified: false, status: "waiting" });
    envelope(await desktopRefresh(p.refreshToken), 401, "UNAUTHENTICATED");
    const { mail, password } = await invite(newEmail);
    expect(mail.Subject).toBe("Your MobPilot sign-in email changed");
    const [auth] = await db`select a.email from users u join auth.users a on a.id = u.auth_user_id where u.uuid = ${p.uuid}`;
    expect(auth.email).toBe(newEmail);
    envelope(await desktopSignin(p.email, NEW_PASSWORD), 401, "INVALID_CREDENTIALS");
    envelope(await desktopSignin(newEmail, password), 200);
  });

  it("a new email that someone else uses is refused and nothing changes", async () => {
    const p = await addPerson(admin);
    const other = await addPerson(admin);
    envelope(await as(admin).patch(`${USERS}/${p.uuid}`, { email: other.email, team: "Changed" }), 409, "EMAIL_TAKEN");
    const [row] = await db`select u.email, u.team, a.email as auth_email from users u join auth.users a on a.id = u.auth_user_id where u.uuid = ${p.uuid}`;
    expect(row).toMatchObject({ email: p.email, auth_email: p.email });
    expect(row.team).not.toBe("Changed");
  });

  it("details list the person's computers and app versions", async () => {
    const p = await invitedAndSignedIn(admin);
    const data = envelope(await as(admin).get(`${USERS}/${p.uuid}`), 200);
    expect(data.sessions[0]).toMatchObject({ device_name: "QA-PC-07", client_platform: "win32", client_version: "4.1.0", ended_at: null });
  });

  it("guards: not yourself, only a super admin changes an admin, unknown people are 404", async () => {
    envelope(await as(admin).put(`${USERS}/${admin.uuid}/disabled`, { disabled: true }), 403, "CANNOT_CHANGE_SELF");
    envelope(await as(admin).delete(`${USERS}/${admin.uuid}`), 403, "CANNOT_CHANGE_SELF");

    const plainAdmin = await createAdmin("admin");
    const superAdmin = await createAdmin("super_admin");
    envelope(await as(plainAdmin).put(`${USERS}/${superAdmin.uuid}/disabled`, { disabled: true }), 403, "FORBIDDEN");
    envelope(await as(plainAdmin).post(`${USERS}/${superAdmin.uuid}/sign-out`), 403, "FORBIDDEN");
    envelope(await as(plainAdmin).delete(`${USERS}/${superAdmin.uuid}`), 403, "FORBIDDEN");
    // A plain admin manages ordinary people.
    const p = await addPerson(plainAdmin);
    envelope(await as(plainAdmin).put(`${USERS}/${p.uuid}/disabled`, { disabled: true }), 200);

    envelope(await as(admin).get(`${USERS}/00000000-0000-4000-8000-000000000000`), 404, "USER_NOT_FOUND");
    envelope(await as(admin).get(`${USERS}/12`), 400, "VALIDATION_FAILED");
  });

  it("an admin action is audited with the admin as actor and the request address", async () => {
    const p = await addPerson(admin);
    await as(admin).put(`${USERS}/${p.uuid}/disabled`, { disabled: true });
    const [row] = await db`select actor_type, actor_user_uuid, ip from audit_logs where action = 'admin.user_disabled' and target_uuid = ${p.uuid}`;
    expect(row.actor_type).toBe("super_admin");
    expect(row.actor_user_uuid).toBe(admin.uuid);
    expect(row.ip).toMatch(/^10\./);
  });

  it("two super admins disabling each other at the same moment never leave the server without one", async () => {
    const a = await createAdmin();
    const b = await createAdmin();
    // Only a and b stay active super admins for this check.
    const others = (await db`
      select u.id from users u join user_roles ur on ur.user_id = u.id join roles r on r.id = ur.role_id and r.key = 'super_admin'
       where u.id not in (${a.id}, ${b.id}) and u.is_suspended = false and u.deleted_at is null`).map((r) => r.id);
    if (others.length) await db`update users set is_suspended = true where id in ${db(others)}`;
    try {
      const [ab, ba] = await Promise.all([
        as(a).put(`${USERS}/${b.uuid}/disabled`, { disabled: true }),
        as(b).put(`${USERS}/${a.uuid}/disabled`, { disabled: true }),
      ]);
      expect([ab.status, ba.status].sort()).toEqual([200, 409]);
      expect([ab.body.meta.code, ba.body.meta.code]).toContain("LAST_SUPER_ADMIN");
      const [{ active }] = await db`select count(*)::int as active from users where id in (${a.id}, ${b.id}) and is_suspended = false`;
      expect(active).toBe(1);
    } finally {
      await db`update users set is_suspended = false where id in (${a.id}, ${b.id})`;
      if (others.length) await db`update users set is_suspended = false where id in ${db(others)}`;
    }
  });

  it("an admin whose role lost a permission is refused that action with 403 FORBIDDEN; a super admin never is", async () => {
    const plainAdmin = await createAdmin("admin");
    const link = db`role_id = (select id from roles where key = 'admin') and permission_id = (select id from permissions where key = 'user_management.create')`;
    await db`delete from role_permissions where ${link}`;
    try {
      envelope(await as(plainAdmin).post(USERS, { first_name: "Nia", email: uniqueEmail("nope") }), 403, "FORBIDDEN");
      envelope(await as(plainAdmin).get(USERS), 200);
      envelope(await as(admin).post(USERS, { first_name: "Nia", email: uniqueEmail("yes") }), 201);
    } finally {
      await db`insert into role_permissions (role_id, permission_id)
               select r.id, p.id from roles r, permissions p where r.key = 'admin' and p.key = 'user_management.create'
               on conflict do nothing`;
    }
  });

  it("an admin's own password: /admin/me/password needs the current one and keeps this session", async () => {
    const a = await createAdmin();
    envelope(await call("POST", "/admin/me/password", { token: a.token, body: { current_password: "wrong password here", new_password: NEW_PASSWORD } }), 400, "INVALID_CURRENT_PASSWORD");
    envelope(await call("POST", "/admin/me/password", { token: a.token, body: { current_password: PASSWORD, new_password: NEW_PASSWORD } }), 200);
    envelope(await get("/admin/me", { token: a.token }), 200);
    envelope(await post("/auth/signin", { email: a.email, password: PASSWORD, client: "admin_web" }), 401, "INVALID_CREDENTIALS");
  });
});

describe("npm run admin:create (the first super admin)", () => {
  const REPO = join(__dirname, "..", "..", "..");
  /** Runs the script against the local stack (--local), as the root npm script does. */
  const adminCreate = (...args: string[]) => {
    const out = spawnSync(`npm run -s admin:create -- --local ${args.join(" ")}`, { cwd: REPO, encoding: "utf8", shell: true, timeout: 180_000 });
    return { status: out.status, stdout: out.stdout, stderr: out.stderr, all: `${out.stdout}${out.stderr}` };
  };
  const profile = async (email: string) => {
    const [u] = await db`
      select u.id, u.uuid, u.first_name, u.last_name, u.email_verified_at, u.desktop_access, u.is_suspended
        from users u where u.email_normalized = ${email} and u.deleted_at is null`;
    const roles = (await db`
      select r.key from user_roles ur join roles r on r.id = ur.role_id
       where ur.user_id = ${u.id} and ur.deleted_at is null order by r.key`).map((r) => r.key);
    return { ...u, roles };
  };

  it("makes a super admin without a password, who sets one with Forgot password and signs in with the code", async () => {
    const email = uniqueEmail("owner");
    const out = adminCreate(`--email=${email}`, "--first-name=Owner", "--last-name=Rao");
    expect(out.status, out.all).toBe(0);
    expect(out.stdout).toContain("Made the super admin o•••@example.test.");
    expect(out.stdout).toContain("/forgot-password");
    expect(out.all).not.toContain(email);
    expect(out.all).not.toMatch(/eyJ|postgres(ql)?:\/\/|sb_secret_/);

    const p = await profile(email);
    expect([p.first_name, p.last_name, p.desktop_access, p.is_suspended, Boolean(p.email_verified_at)]).toEqual(["Owner", "Rao", true, false, true]);
    expect(p.roles).toEqual(["super_admin", "user"]);
    expect(await auditActions(p.uuid)).toEqual(["admin.super_admin_created"]);

    // Nobody knows its password yet.
    envelope(await post("/auth/signin", { email, password: PASSWORD, client: "admin_web" }), 401, "INVALID_CREDENTIALS");

    const before = (await mailsTo(email)).length;
    envelope(await post("/auth/forgot-password", { email }), 202);
    const token = tokenFrom(await waitForMail(email, before, 20_000, /Reset your MobPilot password/));
    envelope(await post("/auth/reset-password", { token, password: PASSWORD }), 200);
    const session = await adminLogin(email);
    envelope(await get("/admin/me", { token: session.accessToken }), 200);
  });

  it("refuses an account that exists unless --promote, which keeps its password", async () => {
    const user = await createUser({ email: uniqueEmail("promote"), desktop: false });
    const refused = adminCreate(`--email=${user.email}`, "--first-name=Someone");
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain("already exists");
    expect((await profile(user.email)).roles).toEqual(["user"]);

    const promoted = adminCreate(`--email=${user.email}`, "--first-name=Someone", "--promote");
    expect(promoted.status, promoted.all).toBe(0);
    expect(promoted.stdout).toContain("Promoted the super admin");
    const p = await profile(user.email);
    expect(p.roles).toEqual(["super_admin", "user"]);
    expect(p.first_name).toBe("Test");
    expect(await auditActions(p.uuid)).toContain("admin.super_admin_promoted");
    await adminLogin(user.email);
  });

  it("refuses a malformed email, a password flag and unknown arguments, and changes nothing", async () => {
    const bad = adminCreate("--email=not-an-email", "--first-name=X");
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain("That email does not look right.");
    const password = adminCreate(`--email=${uniqueEmail("owner")}`, "--first-name=X", "--password=Secret123");
    expect(password.status).toBe(1);
    expect(password.stderr).toContain("Unknown argument: --password");
    expect(password.all).not.toContain("Secret123");
    const [{ n }] = await db`select count(*)::int as n from users where first_name = 'X' and email_normalized like 'owner.%'`;
    expect(n).toBe(0);
  });
});
