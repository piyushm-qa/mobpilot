import request from "supertest";
import { db } from "../src/models";
import { clock } from "../src/utils/clock";
import { sendMail } from "../src/helpers/sendEmail";
import { queue } from "../src/utils/queueConfig";
import { isLocalRequest } from "../src/middlewares/localOnly";
import { PASSWORD, bearer, expectEnvelope, login, mailsTo, makeApp, settle, signup, signupAndVerify, uniqueEmail } from "./helpers/api";
import {
  adminCookie, adminSignin, captureQueue, deliverInvite, desktopSignin, giveRole, jobsFor, makeAdmin, queuedJobs, SignedInAdmin,
} from "./helpers/admin";

/**
 * The admin panel's people (docs/OFFICE_SERVER.md): admin sign-in on this PC only, adding a
 * person, the invite with a temporary password, the first sign-in in the desktop app, and every
 * management action with its guards. The mail queue is replaced by a recorder; the invite job
 * runs here exactly as the worker runs it (services/inviteService.ts handleInviteJob).
 */

const app = makeApp();
const USERS = "/api/admin/user-management/users";
const NEW_PASSWORD = "a long passphrase of my own";
const TEMP_ALPHABET = /^[abcdefghijkmnpqrstuvwxyzACDEFGHJKLMNPQRTUVWXY34679]{14}$/;

beforeAll(() => {
  captureQueue();
});
afterAll(() => jest.restoreAllMocks());
afterEach(() => clock.reset());

const adminApi = (admin: SignedInAdmin) => ({
  get: (path: string) => request(app).get(path).set(bearer(admin.accessToken)),
  post: (path: string, body?: object) => request(app).post(path).set(bearer(admin.accessToken)).send(body ?? {}),
  patch: (path: string, body: object) => request(app).patch(path).set(bearer(admin.accessToken)).send(body),
  put: (path: string, body: object) => request(app).put(path).set(bearer(admin.accessToken)).send(body),
  delete: (path: string) => request(app).delete(path).set(bearer(admin.accessToken)),
});

/** Adds a person through the panel and returns their uuid and email. */
const addPerson = async (admin: SignedInAdmin, details: Record<string, unknown> = {}) => {
  const email = (details.email as string) ?? uniqueEmail("person");
  const res = await adminApi(admin).post(USERS, { first_name: "Ravi", last_name: "Kumar", email, ...details });
  const data = expectEnvelope(res, 201);
  return { uuid: data.user.uuid as string, email, user: data.user };
};

/** Adds a person, delivers the invite and signs them in to the desktop app with the temporary password. */
const invitedAndSignedIn = async (admin: SignedInAdmin) => {
  const person = await addPerson(admin);
  const { password } = await deliverInvite(person.uuid);
  const res = await desktopSignin(app, person.email, password!);
  const data = expectEnvelope(res, 200);
  return { ...person, password: password!, accessToken: data.access_token as string, refreshToken: data.refresh_token as string };
};

/** A person who has chosen their own password and holds a desktop session. */
const activePerson = async (admin: SignedInAdmin) => {
  const p = await invitedAndSignedIn(admin);
  const changed = await request(app)
    .post("/api/auth/change-password")
    .set(bearer(p.accessToken))
    .send({ current_password: p.password, new_password: NEW_PASSWORD });
  expectEnvelope(changed, 200);
  // Changing the password ends the person's other sessions only; this one stays.
  return p;
};

const desktopRefresh = (refreshToken: string) =>
  request(app).post("/api/auth/refresh-token").send({ client: "desktop", refresh_token: refreshToken });

const auditActions = async (targetUuid: string) =>
  (await db.AuditLog.findAll({ where: { chain_key: "platform", target_uuid: targetUuid }, order: [["id", "ASC"]] })).map((r: any) =>
    r.get("action")
  );

// ------------------------------------------------------------------ admin sign-in

describe("admin sign-in (client admin_web)", () => {
  it("signs a super admin in with an httpOnly SameSite=Strict cookie and no refresh token in the body", async () => {
    const email = await signupAndVerify(app);
    await giveRole(email, "super_admin");
    const res = await adminSignin(app, email);
    const data = expectEnvelope(res, 200);
    expect(data.refresh_token).toBeUndefined();
    expect(data.permit).toBeUndefined();
    const raw = ([] as string[]).concat(res.headers["set-cookie"] as any).find((c) => c.startsWith("mp_admin_rt="))!;
    expect(raw).toMatch(/HttpOnly/i);
    expect(raw).toMatch(/Secure/i);
    expect(raw).toMatch(/SameSite=Strict/i);
    expect(raw).toMatch(/Path=\/api\/auth/i);

    const me = expectEnvelope(await request(app).get("/api/admin/me").set(bearer(data.access_token)), 200);
    expect(me.is_super_admin).toBe(true);
    expect(me.must_change_password).toBe(false);
    expect(me.permissions).toEqual(expect.arrayContaining(["user_management.create", "user_management.read", "releases.create"]));
    expect(me.user.email).toBe(email);
  });

  it("tells a member they are not an admin only after the right password, and audits the refusal", async () => {
    const email = await signupAndVerify(app);
    expectEnvelope(await adminSignin(app, email, "wrong password here"), 401, "INVALID_CREDENTIALS");
    expectEnvelope(await adminSignin(app, email), 403, "ADMIN_ACCESS_REQUIRED");
    const user = await db.User.findOne({ where: { email_normalized: email } });
    expect(await auditActions(user!.get("uuid"))).toContain("admin.login_refused");
  });

  it("rotates the admin cookie on refresh and refuses a refresh token sent in the body", async () => {
    const admin = await makeAdmin(app);
    const res = await request(app)
      .post("/api/auth/refresh-token")
      .set("Origin", "http://localhost:5500")
      .set("Cookie", `mp_admin_rt=${admin.cookie}`)
      .send({ client: "admin_web" });
    const data = expectEnvelope(res, 200);
    expect(data.refresh_token).toBeUndefined();
    const next = adminCookie(res);
    expect(next).toBeTruthy();
    expect(next).not.toBe(admin.cookie);
    const body = await request(app).post("/api/auth/refresh-token").send({ client: "admin_web", refresh_token: next });
    expectEnvelope(body, 400);
  });

  it("an admin token is not a member token, and a member token is not an admin token", async () => {
    const admin = await makeAdmin(app);
    expectEnvelope(await request(app).get("/api/user/self").set(bearer(admin.accessToken)), 401, "UNAUTHENTICATED");
    const { accessToken } = await login(app, admin.email);
    expectEnvelope(await request(app).get("/api/admin/me").set(bearer(accessToken)), 401, "UNAUTHENTICATED");
  });

  it("losing the admin role ends the panel session at the next request and the next refresh", async () => {
    const admin = await makeAdmin(app, "admin");
    const role = await db.Role.findOne({ where: { key: "admin" } });
    await db.UserRole.destroy({ where: { user_id: admin.id, role_id: role!.get("id") } });
    expectEnvelope(await request(app).get("/api/admin/me").set(bearer(admin.accessToken)), 403, "ADMIN_ACCESS_REQUIRED");
    const refreshed = await request(app)
      .post("/api/auth/refresh-token")
      .set("Origin", "http://localhost:5500")
      .set("Cookie", `mp_admin_rt=${admin.cookie}`)
      .send({ client: "admin_web" });
    expectEnvelope(refreshed, 401, "UNAUTHENTICATED");
  });
});

// ------------------------------------------------------------------ this PC only

describe("the admin panel answers only on this PC", () => {
  it("a foreign Host header (another PC's address, or DNS rebinding) gets the plain 404", async () => {
    const admin = await makeAdmin(app);
    for (const host of ["192.168.1.40:8790", "mobpilot.evil.example:8790", "localhost.evil.example"]) {
      expectEnvelope(await request(app).get("/api/admin/me").set("Host", host).set(bearer(admin.accessToken)), 404, "NOT_FOUND");
      expectEnvelope(
        await request(app).post("/api/auth/signin").set("Host", host).send({ email: admin.email, password: PASSWORD, client: "admin_web" }),
        404,
        "NOT_FOUND"
      );
    }
    // The same request with a local Host works, so the 404 above is the guard and not the route.
    expectEnvelope(await request(app).get("/api/admin/me").set("Host", "localhost:8790").set(bearer(admin.accessToken)), 200);
  });

  it("a request a local proxy forwards from another PC is refused (req.ip must be loopback too)", async () => {
    const saved = { ...process.env };
    Object.assign(process.env, { TRUSTED_PROXIES: "loopback" });
    let proxied: any;
    try {
      jest.isolateModules(() => {
        proxied = require("../src/app").createApp();
      });
    } finally {
      process.env = saved;
    }
    const admin = await makeAdmin(app);
    const remote = await request(proxied).get("/api/admin/me").set("X-Forwarded-For", "192.168.1.20").set(bearer(admin.accessToken));
    expectEnvelope(remote, 404, "NOT_FOUND");
  });

  it("isLocalRequest checks the socket, req.ip and the Host name together", () => {
    const req = (remoteAddress: string, ip: string, host: string) => ({ socket: { remoteAddress }, ip, headers: { host } }) as any;
    expect(isLocalRequest(req("127.0.0.1", "127.0.0.1", "localhost:8790"))).toBe(true);
    expect(isLocalRequest(req("::ffff:127.0.0.1", "::ffff:127.0.0.1", "127.0.0.1:8790"))).toBe(true);
    expect(isLocalRequest(req("::1", "::1", "[::1]:8790"))).toBe(true);
    expect(isLocalRequest(req("::ffff:192.168.1.20", "::ffff:192.168.1.20", "localhost:8790"))).toBe(false);
    expect(isLocalRequest(req("127.0.0.1", "192.168.1.20", "localhost:8790"))).toBe(false);
    expect(isLocalRequest(req("127.0.0.1", "127.0.0.1", "192.168.1.5:8790"))).toBe(false);
    expect(isLocalRequest(req("127.0.0.1", "127.0.0.1", ""))).toBe(false);
  });
});

// ------------------------------------------------------------------ adding a person

describe("adding a person and their first sign-in", () => {
  let admin: SignedInAdmin;
  beforeEach(async () => {
    admin = await makeAdmin(app);
  });

  it("adds the person, queues an invite job that carries no password, and shows them as waiting", async () => {
    const before = queuedJobs.length;
    const { uuid, user } = await addPerson(admin, { phone: "+91 98765 43210", team: "Payments QA", job_title: "QA engineer" });
    expect(user).toMatchObject({
      first_name: "Ravi", last_name: "Kumar", name: "Ravi Kumar", phone: "+91 98765 43210", team: "Payments QA", job_title: "QA engineer",
      status: "waiting", desktop_access: true, email_verified: false, roles: ["user"], is_admin: false, invite_status: "queued",
    });
    const jobs = queuedJobs.slice(before);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].process).toBe("SEND_INVITE");
    expect(Object.keys(jobs[0].data).sort()).toEqual(["invited_at", "reason", "user_uuid"]);
    expect(jobs[0].data).toMatchObject({ user_uuid: uuid, reason: "invite" });
    expect(await auditActions(uuid)).toContain("admin.user_created");
  });

  it("the invite mails a 14-character temporary password that works once in the desktop app, valid 7 days", async () => {
    const person = await addPerson(admin);
    const { result, mail, password } = await deliverInvite(person.uuid);
    expect(result).toBe("sent");
    expect(mail!.to).toBe(person.email);
    expect(mail!.subject).toBe("Your MobPilot account is ready");
    expect(password).toMatch(TEMP_ALPHABET);
    expect(mail!.context.expires_on).toEqual(expect.any(String));

    const row = await db.User.findOne({ where: { uuid: person.uuid } });
    expect(row!.get("invite_status")).toBe("sent");
    const ttl = (row!.get("temp_password_expires_at") as Date).getTime() - Date.now();
    expect(ttl).toBeGreaterThan(7 * 86_400_000 - 60_000);
    expect(ttl).toBeLessThanOrEqual(7 * 86_400_000 + 1000);

    // The plain password is never stored, logged or shown in the panel.
    const stored = JSON.stringify([row!.toJSON(), ...(await db.AuditLog.findAll({ where: { target_uuid: person.uuid } })).map((r: any) => r.toJSON())]);
    expect(stored).not.toContain(password);
    const details = await adminApi(admin).get(`${USERS}/${person.uuid}`);
    expect(JSON.stringify(details.body)).not.toContain(password);

    const signin = await desktopSignin(app, person.email, password!);
    const data = expectEnvelope(signin, 200);
    expect(data.user.must_change_password).toBe(true);
    expect(typeof data.refresh_token).toBe("string");
    expect(data).toHaveProperty("permit");
  });

  it("until the person chooses a password, only /user/self, change-password and sign-out answer", async () => {
    const p = await invitedAndSignedIn(admin);
    const self = expectEnvelope(await request(app).get("/api/user/self").set(bearer(p.accessToken)), 200);
    expect(self.must_change_password ?? self.user?.must_change_password).toBe(true);
    expectEnvelope(
      await request(app).put("/api/user/update-profile").set(bearer(p.accessToken)).send({ first_name: "Ravi", last_name: "Kumar" }),
      403,
      "PASSWORD_CHANGE_REQUIRED"
    );

    // Wrong current password: 400, never 401 (the app must not treat it as a sign-out).
    expectEnvelope(
      await request(app).post("/api/auth/change-password").set(bearer(p.accessToken)).send({ current_password: "not it at all", new_password: NEW_PASSWORD }),
      400,
      "INVALID_CURRENT_PASSWORD"
    );
    // The new password follows the policy and must differ from the temporary one.
    expectEnvelope(
      await request(app).post("/api/auth/change-password").set(bearer(p.accessToken)).send({ current_password: p.password, new_password: p.password }),
      400
    );

    const changed = expectEnvelope(
      await request(app).post("/api/auth/change-password").set(bearer(p.accessToken)).send({ current_password: p.password, new_password: NEW_PASSWORD }),
      200
    );
    expect(changed.user.must_change_password).toBe(false);
    expect(changed.user.email_verified).toBe(true);
    expect(changed).toHaveProperty("permit");
    const update = await request(app).put("/api/user/update-profile").set(bearer(p.accessToken)).send({ first_name: "Ravi", last_name: "Kumar" });
    expect(update.body.meta.code).not.toBe("PASSWORD_CHANGE_REQUIRED");
    expect(update.status).toBeLessThan(400);

    await settle();
    expect(mailsTo(p.email).map((m) => m.subject)).toContain("Your MobPilot password was changed");
    expectEnvelope(await desktopSignin(app, p.email, p.password), 401, "INVALID_CREDENTIALS");
    expectEnvelope(await desktopSignin(app, p.email, NEW_PASSWORD), 200);
    expect(await auditActions(p.uuid)).toEqual(expect.arrayContaining(["admin.user_created", "user.invite_sent", "user.password_changed"]));

    const listed = expectEnvelope(await adminApi(admin).get(`${USERS}?search=${encodeURIComponent(p.email)}`), 200);
    expect(listed.users).toHaveLength(1);
    expect(listed.users[0]).toMatchObject({ status: "active", device_name: "QA-PC-07", client_platform: "win32", client_version: "4.1.0" });
  });

  it("an expired temporary password is refused with TEMP_PASSWORD_EXPIRED, but only after the right password", async () => {
    const person = await addPerson(admin);
    const { password } = await deliverInvite(person.uuid);
    clock.advance(7 * 86_400_000 + 60_000);
    expectEnvelope(await desktopSignin(app, person.email, "wrong password here"), 401, "INVALID_CREDENTIALS");
    expectEnvelope(await desktopSignin(app, person.email, password!), 403, "TEMP_PASSWORD_EXPIRED");
    // A week later the admin's own panel session has ended too: sign in again to look.
    const again = expectEnvelope(await adminSignin(app, admin.email), 200);
    const listed = expectEnvelope(await request(app).get(`${USERS}?search=${encodeURIComponent(person.email)}`).set(bearer(again.access_token)), 200);
    expect(listed.users[0]).toMatchObject({ status: "waiting", temp_password_expired: true });
  });

  it("refuses an address already in use (any case) and reports every invalid field", async () => {
    const person = await addPerson(admin);
    const dup = await adminApi(admin).post(USERS, { first_name: "Asha", email: person.email.toUpperCase() });
    expectEnvelope(dup, 409, "EMAIL_TAKEN");
    expect(dup.body.data.uuid).toBe(person.uuid);

    const bad = await adminApi(admin).post(USERS, { first_name: "", email: "not-an-email", phone: "call me", role: "super_admin" });
    expectEnvelope(bad, 400, "VALIDATION_FAILED");
  });

  it("a mail that cannot be sent shows the person as \"email not sent\" and audits it", async () => {
    const person = await addPerson(admin);
    (sendMail as jest.Mock).mockRejectedValueOnce(new Error("SMTP refused the login"));
    await expect(deliverInvite(person.uuid)).rejects.toThrow("SMTP refused the login");
    const listed = expectEnvelope(await adminApi(admin).get(`${USERS}?status=email_not_sent&search=${encodeURIComponent(person.email)}`), 200);
    expect(listed.users.map((u: any) => u.uuid)).toEqual([person.uuid]);
    expect(await auditActions(person.uuid)).toContain("user.invite_failed");
  });

  it("an invite the queue did not take shows \"email not sent\" at once", async () => {
    (queue.addQueue as jest.Mock).mockImplementationOnce(async () => undefined);
    const res = await adminApi(admin).post(USERS, { first_name: "Meera", email: uniqueEmail("noqueue") });
    const data = expectEnvelope(res, 201);
    expect(data.user.status).toBe("email_not_sent");
    expect(res.body.meta.message).toMatch(/could not be queued/);
  });

  it("\"send new password\" ends sessions and only the newest password works; an older job does nothing", async () => {
    const p = await invitedAndSignedIn(admin);
    const firstJob = jobsFor(p.uuid)[0];
    expectEnvelope(await adminApi(admin).post(`${USERS}/${p.uuid}/send-password`), 200);
    expectEnvelope(await desktopRefresh(p.refreshToken), 401, "UNAUTHENTICATED");

    const { handleInviteJob } = require("../src/services/inviteService");
    expect(await handleInviteJob(firstJob.data)).toBe("skipped: replaced by a newer invite");
    const { password: second, mail } = await deliverInvite(p.uuid);
    expect(mail!.subject).toBe("Your new MobPilot password");
    expect(second).not.toBe(p.password);
    expectEnvelope(await desktopSignin(app, p.email, p.password), 401, "INVALID_CREDENTIALS");
    expectEnvelope(await desktopSignin(app, p.email, second!), 200);
  });

  it("search finds people by email, name or team, and hides deleted people", async () => {
    const team = `Team ${Date.now().toString(36)}`;
    const a = await addPerson(admin, { first_name: "Zoya", last_name: "Mehta", team });
    const b = await addPerson(admin, { first_name: "Kabir", last_name: null, team });
    const byTeam = expectEnvelope(await adminApi(admin).get(`${USERS}?search=${encodeURIComponent(team)}`), 200);
    expect(byTeam.users.map((u: any) => u.uuid).sort()).toEqual([a.uuid, b.uuid].sort());
    const byName = expectEnvelope(await adminApi(admin).get(`${USERS}?search=${encodeURIComponent("zoya meh")}`), 200);
    expect(byName.users.map((u: any) => u.uuid)).toContain(a.uuid);
    const byPart = expectEnvelope(await adminApi(admin).get(`${USERS}?search=${encodeURIComponent(a.email.slice(0, 12))}`), 200);
    expect(byPart.users.map((u: any) => u.uuid)).toContain(a.uuid);
    // Wildcards in the search are text, not patterns.
    const wild = expectEnvelope(await adminApi(admin).get(`${USERS}?search=${encodeURIComponent("%")}`), 200);
    expect(wild.users.every((u: any) => `${u.name} ${u.email} ${u.team ?? ""}`.includes("%"))).toBe(true);

    expectEnvelope(await adminApi(admin).delete(`${USERS}/${b.uuid}`), 200);
    const after = expectEnvelope(await adminApi(admin).get(`${USERS}?search=${encodeURIComponent(team)}`), 200);
    expect(after.users.map((u: any) => u.uuid)).toEqual([a.uuid]);
  });
});

// ------------------------------------------------------------------ managing people

describe("managing people", () => {
  let admin: SignedInAdmin;
  beforeEach(async () => {
    admin = await makeAdmin(app);
  });

  it("access off locks the desktop app at once and says why; on again lets the same password work", async () => {
    const p = await activePerson(admin);
    const off = expectEnvelope(await adminApi(admin).put(`${USERS}/${p.uuid}/desktop-access`, { enabled: false }), 200);
    expect(off.user.status).toBe("access_off");
    expectEnvelope(await request(app).get("/api/user/self").set(bearer(p.accessToken)), 403, "DESKTOP_ACCESS_REQUIRED");
    expectEnvelope(await desktopRefresh(p.refreshToken), 403, "DESKTOP_ACCESS_REQUIRED");
    expectEnvelope(await desktopSignin(app, p.email, "wrong password here"), 401, "INVALID_CREDENTIALS");
    expectEnvelope(await desktopSignin(app, p.email, NEW_PASSWORD), 403, "DESKTOP_ACCESS_REQUIRED");

    const before = jobsFor(p.uuid).length;
    const on = expectEnvelope(await adminApi(admin).put(`${USERS}/${p.uuid}/desktop-access`, { enabled: true }), 200);
    expect(on.user.status).toBe("active");
    expect(jobsFor(p.uuid)).toHaveLength(before); // they chose their own password: nothing to send
    expectEnvelope(await desktopSignin(app, p.email, NEW_PASSWORD), 200);
    expect(await auditActions(p.uuid)).toEqual(expect.arrayContaining(["admin.desktop_access_off", "admin.desktop_access_on"]));
  });

  it("access must be a real boolean", async () => {
    const p = await addPerson(admin);
    expectEnvelope(await adminApi(admin).put(`${USERS}/${p.uuid}/desktop-access`, { enabled: "false" }), 400, "VALIDATION_FAILED");
  });

  it("a self-registered account with an unproved email gets a new temporary password when access is turned on", async () => {
    const email = uniqueEmail("selfreg");
    expect((await signup(app, email)).status).toBe(202);
    const user = await db.User.findOne({ where: { email_normalized: email } });
    const { accessToken } = await login(app, email);
    const uuid = user!.get("uuid") as string;
    expectEnvelope(await adminApi(admin).put(`${USERS}/${uuid}/desktop-access`, { enabled: true }), 200);
    expect(jobsFor(uuid).map((j) => j.data.reason)).toEqual(["invite"]);
    expectEnvelope(await request(app).get("/api/user/self").set(bearer(accessToken)), 401, "UNAUTHENTICATED");
    const { password } = await deliverInvite(uuid);
    expectEnvelope(await desktopSignin(app, email, PASSWORD), 401, "INVALID_CREDENTIALS");
    expectEnvelope(await desktopSignin(app, email, password!), 200);
  });

  it("disable ends every session with ACCOUNT_SUSPENDED; enable lets the person back in", async () => {
    const p = await activePerson(admin);
    const off = expectEnvelope(await adminApi(admin).put(`${USERS}/${p.uuid}/disabled`, { disabled: true }), 200);
    expect(off.user.status).toBe("disabled");
    expectEnvelope(await desktopRefresh(p.refreshToken), 403, "ACCOUNT_SUSPENDED");
    expectEnvelope(await request(app).get("/api/user/self").set(bearer(p.accessToken)), 403, "ACCOUNT_SUSPENDED");
    expectEnvelope(await adminApi(admin).post(`${USERS}/${p.uuid}/send-password`), 409, "ACCOUNT_DISABLED");
    // Details can still be edited while disabled.
    expectEnvelope(await adminApi(admin).patch(`${USERS}/${p.uuid}`, { job_title: "Lead QA" }), 200);

    const on = expectEnvelope(await adminApi(admin).put(`${USERS}/${p.uuid}/disabled`, { disabled: false }), 200);
    expect(on.user.status).toBe("active");
    expectEnvelope(await desktopSignin(app, p.email, NEW_PASSWORD), 200);
  });

  it("sign out everywhere ends the sessions but keeps the password", async () => {
    const p = await activePerson(admin);
    const res = expectEnvelope(await adminApi(admin).post(`${USERS}/${p.uuid}/sign-out`), 200);
    expect(res.sessions_ended).toBeGreaterThanOrEqual(1);
    expectEnvelope(await desktopRefresh(p.refreshToken), 401, "UNAUTHENTICATED");
    expectEnvelope(await desktopSignin(app, p.email, NEW_PASSWORD), 200);
  });

  it("delete hides the person, ends sessions with ACCOUNT_DELETED, and the address can be added again", async () => {
    const p = await activePerson(admin);
    expectEnvelope(await adminApi(admin).delete(`${USERS}/${p.uuid}`), 200);
    expectEnvelope(await adminApi(admin).get(`${USERS}/${p.uuid}`), 404, "USER_NOT_FOUND");
    expectEnvelope(await desktopRefresh(p.refreshToken), 403, "ACCOUNT_DELETED");
    expectEnvelope(await desktopSignin(app, p.email, NEW_PASSWORD), 401, "INVALID_CREDENTIALS");
    const again = await addPerson(admin, { email: p.email });
    expect(again.uuid).not.toBe(p.uuid);
    expect(await auditActions(p.uuid)).toContain("admin.user_deleted");
  });

  it("a new email signs the person out and sends a new temporary password to the new address", async () => {
    const p = await activePerson(admin);
    const newEmail = uniqueEmail("moved");
    const res = expectEnvelope(await adminApi(admin).patch(`${USERS}/${p.uuid}`, { email: newEmail, team: "Mobile QA" }), 200);
    expect(res.user).toMatchObject({ email: newEmail, team: "Mobile QA", email_verified: false, status: "waiting" });
    expectEnvelope(await desktopRefresh(p.refreshToken), 401, "UNAUTHENTICATED");
    const { mail, password } = await deliverInvite(p.uuid);
    expect(mail!.to).toBe(newEmail);
    expect(mail!.subject).toBe("Your MobPilot sign-in email changed");
    expectEnvelope(await desktopSignin(app, p.email, NEW_PASSWORD), 401, "INVALID_CREDENTIALS");
    expectEnvelope(await desktopSignin(app, newEmail, password!), 200);
  });

  it("details list the person's computers and app versions", async () => {
    const p = await invitedAndSignedIn(admin);
    const data = expectEnvelope(await adminApi(admin).get(`${USERS}/${p.uuid}`), 200);
    expect(data.sessions[0]).toMatchObject({ device_name: "QA-PC-07", client_platform: "win32", client_version: "4.1.0", ended_at: null });
  });

  it("guards: not yourself, only a super admin changes an admin, unknown people are 404", async () => {
    expectEnvelope(await adminApi(admin).put(`${USERS}/${admin.uuid}/disabled`, { disabled: true }), 403, "CANNOT_CHANGE_SELF");
    expectEnvelope(await adminApi(admin).delete(`${USERS}/${admin.uuid}`), 403, "CANNOT_CHANGE_SELF");

    const plainAdmin = await makeAdmin(app, "admin");
    const superAdmin = await makeAdmin(app, "super_admin");
    expectEnvelope(await adminApi(plainAdmin).put(`${USERS}/${superAdmin.uuid}/disabled`, { disabled: true }), 403, "FORBIDDEN");
    expectEnvelope(await adminApi(plainAdmin).post(`${USERS}/${superAdmin.uuid}/sign-out`), 403, "FORBIDDEN");
    // A plain admin manages ordinary people.
    const p = await addPerson(plainAdmin);
    expectEnvelope(await adminApi(plainAdmin).put(`${USERS}/${p.uuid}/disabled`, { disabled: true }), 200);

    expectEnvelope(await adminApi(admin).get(`${USERS}/00000000-0000-4000-8000-000000000000`), 404, "USER_NOT_FOUND");
    expectEnvelope(await adminApi(admin).get(`${USERS}/12`), 400, "VALIDATION_FAILED");
  });

  it("an admin action is audited with the super admin as actor and the request IP", async () => {
    const p = await addPerson(admin);
    await adminApi(admin).put(`${USERS}/${p.uuid}/disabled`, { disabled: true });
    const row = await db.AuditLog.findOne({ where: { action: "admin.user_disabled", target_uuid: p.uuid } });
    expect(row!.get("actor_type")).toBe("super_admin");
    expect(row!.get("actor_user_uuid")).toBe(admin.uuid);
    expect(row!.get("ip")).toBeTruthy();
  });

  it("two super admins disabling each other at the same moment never leave the server without one", async () => {
    const a = await makeAdmin(app);
    const b = await makeAdmin(app);
    // Only a and b stay active super admins for this check.
    const superRole = await db.Role.findOne({ where: { key: "super_admin" } });
    const others = (await db.UserRole.findAll({ where: { role_id: superRole!.get("id") } }))
      .map((r: any) => String(r.get("user_id")))
      .filter((id: string) => id !== a.id && id !== b.id);
    await db.User.update({ is_suspended: true }, { where: { id: others } });
    try {
      const [ab, ba] = await Promise.all([
        adminApi(a).put(`${USERS}/${b.uuid}/disabled`, { disabled: true }),
        adminApi(b).put(`${USERS}/${a.uuid}/disabled`, { disabled: true }),
      ]);
      expect([ab.status, ba.status].sort()).toEqual([200, 409]);
      expect([ab.body.meta.code, ba.body.meta.code]).toContain("LAST_SUPER_ADMIN");
      const active = await db.User.count({ where: { id: [a.id, b.id], is_suspended: false } });
      expect(active).toBe(1);
    } finally {
      await db.User.update({ is_suspended: false }, { where: { id: [...others, a.id, b.id] } });
    }
  });

  it("an admin whose role lost a permission is refused that action with 403 FORBIDDEN; a super admin never is", async () => {
    const plainAdmin = await makeAdmin(app, "admin");
    const role = await db.Role.findOne({ where: { key: "admin" } });
    const permission = await db.Permission.findOne({ where: { key: "user_management.create" } });
    const where = { role_id: role!.get("id"), permission_id: permission!.get("id") };
    const links = (await db.RolePermission.findAll({ where })).map((r: any) => r.toJSON());
    await db.RolePermission.destroy({ where, force: true });
    try {
      expectEnvelope(await adminApi(plainAdmin).post(USERS, { first_name: "Nia", email: uniqueEmail("nope") }), 403, "FORBIDDEN");
      expectEnvelope(await adminApi(plainAdmin).get(USERS), 200);
      expectEnvelope(await adminApi(admin).post(USERS, { first_name: "Nia", email: uniqueEmail("yes") }), 201);
    } finally {
      for (const link of links) await db.RolePermission.create(link);
    }
  });
});
