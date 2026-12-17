import { createHash, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import {
  type Admin, PASSWORD, WEB, as, buttonLink, call, clearRateLimits, codeFrom, createAdmin, createUser, db, desktopSignin, envelope, get, keys, login,
  mailsTo, newIp, post, readMail, settle, signup, tokenFrom, travel, uniqueEmail, waitForMail,
} from "./helpers";

/**
 * The cloud server's own parts: the admin sign-in code, sign-ups waiting for approval and their
 * emails, mail sent after the answer with its job log, rate limits kept in Postgres, and the daily
 * clean-up route the database's scheduler calls.
 */

const USERS = "/admin/user-management/users";
const CODE_MAIL = /sign-in code$/;

// ------------------------------------------------------------------ admin sign-in code

describe("admin sign-in with an emailed code", () => {
  let admin: Awaited<ReturnType<typeof createUser>>;

  beforeAll(async () => {
    admin = await createUser({ roles: ["admin"], desktop: true, email: uniqueEmail("codeadmin") });
  });

  /** Password step: returns the challenge and the code from the email. */
  const passwordStep = async (ip = newIp()) => {
    const before = (await mailsTo(admin.email)).filter((m) => CODE_MAIL.test(m.Subject)).length;
    const res = await post("/auth/signin", { email: admin.email, password: PASSWORD, client: "admin_web" }, { ip });
    const data = envelope(res, 200);
    const mail = await waitForMail(admin.email, before, 20_000, CODE_MAIL);
    return { data, res, mail, code: codeFrom(mail), ip };
  };
  const verify = (challenge: string, code: string) => post("/auth/signin/verify-code", { challenge, code });

  it("answers the password with a challenge, no session and no cookie, and emails a 6-digit code saying where from", async () => {
    const { data, res, code, mail, ip } = await passwordStep();
    expect(data).toEqual({
      code_required: true, challenge: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/), expires_in: 600, email_hint: expect.stringMatching(/^c•••@example\.test$/),
    });
    expect(res.setCookies).toEqual([]);
    expect(code).toMatch(/^\d{6}$/);
    expect(mail.HTML).toContain(ip);
    // Only hashes are kept: neither the code nor the challenge is in the table.
    const rows = await db`select challenge_hash, code_hash from sign_in_codes where user_id = ${admin.id}`;
    expect(JSON.stringify(rows)).not.toContain(data.challenge);
    expect(rows.every((r) => r.code_hash !== code && /^[0-9a-f]{64}$/.test(r.code_hash))).toBe(true);
  });

  it("opens the admin session with the right code, once", async () => {
    const { data, code } = await passwordStep();
    const res = await verify(data.challenge, code);
    const session = envelope(res, 200);
    expect(session.access_token).toEqual(expect.any(String));
    expect(session.refresh_token).toBeUndefined();
    expect(res.setCookies.join(";")).toMatch(/mp_admin_rt=/);
    envelope(await get("/admin/me", { token: session.access_token }), 200);
    // The same code again: the challenge is used up.
    envelope(await verify(data.challenge, code), 400, "CODE_EXPIRED");
  });

  it("counts wrong codes and stops the challenge after 5, even for the right code", async () => {
    const { data, code } = await passwordStep();
    const wrong = code === "000000" ? "111111" : "000000";
    for (let left = 4; left >= 1; left--) expect(envelope(await verify(data.challenge, wrong), 400, "CODE_WRONG")).toEqual({ tries_left: left });
    envelope(await verify(data.challenge, wrong), 400, "CODE_EXPIRED");
    envelope(await verify(data.challenge, code), 400, "CODE_EXPIRED");
    const [{ failures }] = await db`select count(*)::int as failures from audit_logs where target_uuid = ${admin.uuid} and action like 'admin.login_code%' and action <> 'admin.login_code_sent'`;
    expect(failures).toBeGreaterThanOrEqual(5);
  });

  it("refuses a code after its 10 minutes", async () => {
    const { data, code } = await passwordStep();
    await travel(admin.id, 10 * 60 + 1);
    envelope(await verify(data.challenge, code), 400, "CODE_EXPIRED");
  });

  it("sends a new code at most once a minute and at most 3 times, and the old code stops working", async () => {
    const { data, code } = await passwordStep();
    const early = await post("/auth/signin/resend-code", { challenge: data.challenge });
    expect(envelope(early, 429, "RATE_LIMITED").retry_after).toBeGreaterThan(0);
    expect(Number(early.headers.get("retry-after"))).toBeGreaterThan(0);

    let latest = code;
    for (let i = 0; i < 3; i++) {
      await travel(admin.id, 61);
      const before = (await mailsTo(admin.email)).filter((m) => CODE_MAIL.test(m.Subject)).length;
      expect(envelope(await post("/auth/signin/resend-code", { challenge: data.challenge }), 200)).toEqual({ expires_in: 600 });
      latest = codeFrom(await waitForMail(admin.email, before, 20_000, CODE_MAIL));
    }
    await travel(admin.id, 61);
    envelope(await post("/auth/signin/resend-code", { challenge: data.challenge }), 400, "CODE_EXPIRED");
    if (latest !== code) envelope(await verify(data.challenge, code), 400, "CODE_WRONG");
    envelope(await verify(data.challenge, latest), 200);
  });

  it("refuses a malformed challenge or code before looking anything up", async () => {
    envelope(await verify("short", "123456"), 400, "VALIDATION_FAILED");
    envelope(await verify("a".repeat(43), "12345"), 400, "VALIDATION_FAILED");
    envelope(await verify("a".repeat(43), "12a456"), 400, "VALIDATION_FAILED");
    envelope(await verify("a".repeat(43), "123456"), 400, "CODE_EXPIRED");
  });

  it("leaves desktop and website sign-in without a code", async () => {
    envelope(await desktopSignin(admin.email, PASSWORD), 200);
    expect(envelope(await post("/auth/signin", { email: admin.email, password: PASSWORD }), 200).access_token).toEqual(expect.any(String));
  });
});

// ------------------------------------------------------------------ sign-ups waiting for approval

describe("sign-ups wait for an admin's approval", () => {
  let admin: Admin;
  const rowFor = async (email: string, status?: string) => {
    const q = new URLSearchParams({ search: email, ...(status ? { status } : {}) });
    // deno-lint-ignore no-explicit-any
    return envelope(await as(admin).get(`${USERS}?${q}`), 200).users.find((u: any) => u.email === email);
  };

  beforeAll(async () => {
    admin = await createAdmin();
  });

  it("tells every admin when someone confirms their email, with a link to the people waiting", async () => {
    const email = uniqueEmail("newcomer");
    envelope(await signup(email, { first_name: "Asha", last_name: "Rao" }), 202);
    const verifyMail = await waitForMail(email);
    const NOTICE = /New sign-up/;
    const before = (await mailsTo(admin.email)).filter((m) => NOTICE.test(m.Subject)).length;
    // Not at sign-up: only a confirmed address reaches the admins.
    await settle();
    expect((await mailsTo(admin.email)).filter((m) => NOTICE.test(m.Subject))).toHaveLength(before);
    expect((await rowFor(email))?.status).toBe("unconfirmed");

    envelope(await post("/auth/verify-email", { token: tokenFrom(verifyMail) }), 200);
    const notice = await waitForMail(admin.email, before, 20_000, NOTICE);
    expect(notice.Subject).toBe("New sign-up waiting for approval");
    expect(notice.HTML).toContain(email);
    expect(buttonLink(notice)).toBe(`${WEB}/admin/users?status=pending`);
    expect((await rowFor(email, "pending"))?.status).toBe("pending");
  });

  it("keeps them out of the desktop app until approved, then emails them once", async () => {
    const user = await createUser({ email: uniqueEmail("waiting") });
    envelope(await desktopSignin(user.email, PASSWORD), 403, "DESKTOP_ACCESS_REQUIRED");
    const web = await login(user.email);
    expect(envelope(await get("/user/self", { token: web.accessToken }), 200).desktop_access).toBe("waiting");

    const row = await rowFor(user.email, "pending");
    const approved = envelope(await as(admin).put(`${USERS}/${row.uuid}/desktop-access`, { enabled: true }), 200);
    expect(approved.user.status).toBe("active");
    const mail = await waitForMail(user.email, 0, 20_000, /You can now use MobPilot/);
    expect(mail.HTML).not.toMatch(/monospace;[^>]*>[A-Za-z0-9]{14}</);
    expect(buttonLink(mail)).toBe(`${WEB}/download`);

    // Their own password works in the app; nothing was reset.
    envelope(await desktopSignin(user.email, PASSWORD), 200);
    expect(envelope(await get("/user/self", { token: web.accessToken }), 200).desktop_access).toBe("approved");

    // Off and on again is not a new approval: no second email, and the status is "access off" meanwhile.
    envelope(await as(admin).put(`${USERS}/${row.uuid}/desktop-access`, { enabled: false }), 200);
    expect((await rowFor(user.email))?.status).toBe("access_off");
    expect(envelope(await get("/user/self", { token: web.accessToken }), 200).desktop_access).toBe("off");
    envelope(await as(admin).put(`${USERS}/${row.uuid}/desktop-access`, { enabled: true }), 200);
    await settle();
    expect((await mailsTo(user.email)).filter((m) => m.Subject === "You can now use MobPilot")).toHaveLength(1);
  });

  it("does not list people the admin added as waiting for approval", async () => {
    const email = uniqueEmail("added");
    const added = envelope(await as(admin).post(USERS, { first_name: "Added", email }), 201);
    expect(added.user.status).not.toBe("pending");
    expect(await rowFor(email, "pending")).toBeUndefined();
  });
});

// ------------------------------------------------------------------ mail after the answer

describe("mail sent after the answer", () => {
  it("logs each job, and the log keeps no full address", async () => {
    const email = uniqueEmail("logged");
    envelope(await signup(email), 202);
    await waitForMail(email);
    await settle(500);
    const local = email.split("@")[0];
    const logs = await db`
      select status, data from queue_logs where process_name = 'SEND_MAIL' order by id desc limit 200`;
    const mine = logs.filter((l) => String(l.data).includes(`${local[0]}***@example.test`) && String(l.data).includes("Verify your email"));
    expect(mine.length).toBeGreaterThan(0);
    expect(mine[0].status).toBe("SUCCESS");
    expect(JSON.stringify(logs)).not.toContain(email);
  });

  it("each email is HTML with its images inline, from the configured sender", async () => {
    const email = uniqueEmail("looks");
    envelope(await signup(email, { first_name: "Mira" }), 202);
    const mail = await waitForMail(email);
    const full = await readMail(mail.ID);
    expect(full.HTML).toContain("Hi Mira,");
    expect(full.Inline.length).toBeGreaterThan(0);
    for (const part of full.Inline) expect(full.HTML).toContain(`cid:${part.ContentID}`);
    const raw = await (await fetch(`http://127.0.0.1:54324/api/v1/message/${mail.ID}/headers`)).json() as Record<string, string[]>;
    expect(raw.From?.[0]).toContain("no-reply@mobpilot.test");
  });
});

// ------------------------------------------------------------------ rate limits in Postgres

describe("rate limits kept in Postgres", () => {
  it("allows 20 public auth requests per address per 15 minutes, then answers 429 with Retry-After", async () => {
    await clearRateLimits();
    const ip = newIp();
    for (let i = 0; i < 20; i++) envelope(await post("/auth/forgot-password", { email: uniqueEmail("ghost") }, { ip }), 202);
    const over = await post("/auth/forgot-password", { email: uniqueEmail("ghost") }, { ip });
    expect(envelope(over, 429, "RATE_LIMITED").retry_after).toBeGreaterThan(0);
    expect(Number(over.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(over.headers.get("ratelimit-policy")).toBe("20;w=900");
    // Another address is not affected.
    envelope(await post("/auth/forgot-password", { email: uniqueEmail("ghost") }, { ip: newIp() }), 202);
  });

  it("stops password guessing for one email after 10 failures, from any address; successes do not count", async () => {
    await clearRateLimits();
    const user = await createUser();
    for (let i = 0; i < 3; i++) await login(user.email, { ip: newIp() });
    for (let i = 0; i < 10; i++) envelope(await post("/auth/signin", { email: user.email, password: `wrong ${i} password` }, { ip: newIp() }), 401);
    envelope(await post("/auth/signin", { email: user.email, password: PASSWORD }, { ip: newIp() }), 429, "RATE_LIMITED");
    // Another person on the same addresses signs in fine.
    await login((await createUser()).email, { ip: newIp() });
  });

  it("keeps no address or email in the table, only hashes", async () => {
    const ip = newIp();
    const email = uniqueEmail("hashed");
    await post("/auth/signin", { email, password: "wrong password here" }, { ip });
    const rows = await db`select key from rate_limits`;
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => /^[0-9a-f]{64}$/.test(r.key))).toBe(true);
    expect(JSON.stringify(rows)).not.toContain(ip);
    expect(JSON.stringify(rows)).not.toContain(email);
  });

  it("a direct call with a forged address cannot reach the limiters at all", async () => {
    await clearRateLimits();
    for (let i = 0; i < 3; i++) {
      const res = await call("POST", "/auth/forgot-password", {
        direct: true,
        body: { email: uniqueEmail("ghost") },
        headers: { "x-vercel-forwarded-for": newIp(), "x-mobpilot-proxy": "not-the-secret", "x-forwarded-for": newIp(), "cf-connecting-ip": newIp() },
      });
      envelope(res, 404, "NOT_FOUND");
    }
    expect(await db`select 1 from rate_limits`).toHaveLength(0);
  });
});

// ------------------------------------------------------------------ the daily clean-up route

describe("GET /api/internal/cleanup", () => {
  it("runs only for the scheduler's secret", async () => {
    envelope(await get("/internal/cleanup"), 401, "UNAUTHENTICATED");
    envelope(await call("GET", "/internal/cleanup", { headers: { authorization: `Bearer ${"x".repeat(keys.cronSecret.length)}` } }), 401, "UNAUTHENTICATED");
    envelope(await call("GET", "/internal/cleanup", { headers: { authorization: keys.cronSecret } }), 401, "UNAUTHENTICATED");
    envelope(await call("POST", "/internal/cleanup", { headers: { authorization: `Bearer ${keys.cronSecret}` } }), 404, "NOT_FOUND");
    const done = envelope(await call("GET", "/internal/cleanup", { headers: { authorization: `Bearer ${keys.cronSecret}` } }), 200);
    expect(done).toMatchObject({
      failed: [], rate_limits_removed: expect.any(Number), sign_in_codes_removed: expect.any(Number),
      refresh_tokens_removed: expect.any(Number), email_tokens_removed: expect.any(Number),
    });
  });

  it("removes rate-limit windows, codes, refresh tokens and links that ended more than a day ago, and keeps the rest", async () => {
    const oldKey = createHash("sha256").update(randomUUID()).digest("hex");
    const liveKey = createHash("sha256").update(randomUUID()).digest("hex");
    await db`insert into rate_limits (key, hits, reset_at) values (${oldKey}, 3, now() - interval '2 days'), (${liveKey}, 1, now() + interval '10 minutes')`;
    const user = await createUser();
    const session = await login(user.email);
    await db`update email_tokens set expires_at = now() - interval '2 days' where user_id = ${user.id}`;
    const done = envelope(await call("GET", "/internal/cleanup", { headers: { authorization: `Bearer ${keys.cronSecret}` } }), 200);
    expect(done.rate_limits_removed).toBeGreaterThanOrEqual(1);
    expect(done.email_tokens_removed).toBeGreaterThanOrEqual(1);
    expect(await db`select 1 from rate_limits where key = ${oldKey}`).toHaveLength(0);
    expect(await db`select 1 from rate_limits where key = ${liveKey}`).toHaveLength(1);
    expect(await db`select 1 from email_tokens where user_id = ${user.id}`).toHaveLength(0);
    // A live session is untouched.
    envelope(await post("/auth/refresh-token", undefined, { origin: WEB, cookie: `mp_rt=${session.refreshToken}` }), 200);
  });

  it("marks the jobs and invites a stopped worker left behind", async () => {
    const person = await createUser({ desktop: true });
    await db`update users set invite_status = 'queued', invited_at = now() - interval '2 hours' where id = ${person.id}`;
    const stuck = `mail:${randomUUID()}`;
    const fresh = `mail:${randomUUID()}`;
    await db`insert into queue_logs (queue_id, process_name, status, data, started_at)
             values (${stuck}, 'SEND_MAIL', 'INPROCESS', '{}', now() - interval '2 hours'),
                    (${fresh}, 'SEND_MAIL', 'INPROCESS', '{}', now())`;
    const done = envelope(await call("GET", "/internal/cleanup", { headers: { authorization: `Bearer ${keys.cronSecret}` } }), 200);
    expect(done.stopped_jobs_marked).toBeGreaterThanOrEqual(1);
    expect(done.stuck_invites_marked).toBeGreaterThanOrEqual(1);
    expect((await db`select status from queue_logs where queue_id = ${stuck}`)[0].status).toBe("FAILED");
    expect((await db`select status from queue_logs where queue_id = ${fresh}`)[0].status).toBe("INPROCESS");
    expect((await db`select invite_status from users where id = ${person.id}`)[0].invite_status).toBe("failed");
    await db`delete from queue_logs where queue_id = ${fresh}`;
  });

  it("the database's scheduler is set to call it daily, with the address and secret kept in Vault", async () => {
    const jobs = await db`select schedule, command from cron.job where jobname = 'mobpilot-daily-cleanup'`;
    expect(jobs).toHaveLength(1);
    expect(jobs[0].schedule).toBe("30 21 * * *");
    expect(jobs[0].command).not.toMatch(/Bearer [A-Za-z0-9_-]{16,}/);
  });
});
