import express from "express";
import { rateLimit } from "express-rate-limit";
import request from "supertest";
import { Readable } from "stream";
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from "crypto";
import { db } from "../src/models";
import envs from "../src/utils/envConfig";
import { clock } from "../src/utils/clock";
import { queue, queueLogId } from "../src/utils/queueConfig";
import { settleAfterResponse } from "../src/utils/afterResponse";
import { queueListEnum, queueProcessList } from "../src/helpers/queue";
import { sendMail } from "../src/helpers/sendEmail";
import { PostgresRateLimitStore, pruneRateLimits } from "../src/middlewares/rateLimitStore";
import { cleanupReleases, resetReleaseKeysForTests } from "../src/services/releaseService";
import { BlobInfo, BlobStore, setBlobStoreForTests } from "../src/services/releaseBlob";
import { bearer, expectEnvelope, login, makeApp, mailsTo, PASSWORD, settle, signup, signupAndVerify, tokenFrom, uniqueEmail, waitForMail } from "./helpers/api";
import { adminSignin, captureQueue, desktopSignin, giveRole, makeAdmin, SignedInAdmin } from "./helpers/admin";
import { mailbox } from "./helpers/recorders";

/**
 * The cloud server (docs/CLOUD_SERVER.md): the admin sign-in code, sign-ups waiting for approval
 * and their emails, mail without Redis (QUEUE_MODE=direct), rate limits shared through Postgres,
 * installers in Vercel Blob (a fake store here) and the daily clean-up route.
 */

const app = makeApp();
const USERS = "/api/admin/user-management/users";
let inviteQueue: jest.SpyInstance;

beforeAll(() => {
  inviteQueue = captureQueue();
});
afterAll(() => inviteQueue.mockRestore());
afterEach(() => clock.reset());

// ------------------------------------------------------------------ admin sign-in code

describe("admin sign-in with an emailed code", () => {
  let email: string;

  beforeAll(async () => {
    email = await signupAndVerify(app, uniqueEmail("codeadmin"));
    await giveRole(email, "admin");
    envs.ADMIN_SIGNIN_CODE = true;
  });
  afterAll(() => {
    envs.ADMIN_SIGNIN_CODE = false;
  });

  /** Password step: returns the challenge and the code from the email. */
  const passwordStep = async () => {
    const before = mailsTo(email).length;
    const res = await adminSignin(app, email);
    const data = expectEnvelope(res, 200);
    const mail = await waitForMail(email, before);
    expect(mail.templateName).toBe("sign-in-code");
    return { data, res, code: String(mail.context.code) };
  };

  it("answers the password with a challenge, no session and no cookie, and emails a 6-digit code", async () => {
    const { data, res, code } = await passwordStep();
    expect(data).toEqual({ code_required: true, challenge: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/), expires_in: 600, email_hint: expect.stringMatching(/^c•••@example\.test$/) });
    expect(res.headers["set-cookie"]).toBeUndefined();
    expect(code).toMatch(/^\d{6}$/);
  });

  it("opens the admin session with the right code, once", async () => {
    const { data, code } = await passwordStep();
    const res = await request(app).post("/api/auth/signin/verify-code").send({ challenge: data.challenge, code });
    const session = expectEnvelope(res, 200);
    expect(session.access_token).toEqual(expect.any(String));
    expect(session.refresh_token).toBeUndefined();
    expect(String(res.headers["set-cookie"])).toMatch(/mp_admin_rt=/);
    expectEnvelope(await request(app).get("/api/admin/me").set(bearer(session.access_token)), 200);
    // The same code again: the challenge is used up.
    expectEnvelope(await request(app).post("/api/auth/signin/verify-code").send({ challenge: data.challenge, code }), 400, "CODE_EXPIRED");
  });

  it("counts wrong codes and stops the challenge after 5, even for the right code", async () => {
    const { data, code } = await passwordStep();
    const wrong = code === "000000" ? "111111" : "000000";
    for (let left = 4; left >= 1; left--) {
      const res = await request(app).post("/api/auth/signin/verify-code").send({ challenge: data.challenge, code: wrong });
      expect(expectEnvelope(res, 400, "CODE_WRONG")).toEqual({ tries_left: left });
    }
    expectEnvelope(await request(app).post("/api/auth/signin/verify-code").send({ challenge: data.challenge, code: wrong }), 400, "CODE_EXPIRED");
    expectEnvelope(await request(app).post("/api/auth/signin/verify-code").send({ challenge: data.challenge, code }), 400, "CODE_EXPIRED");
  });

  it("refuses a code after its 10 minutes", async () => {
    const { data, code } = await passwordStep();
    clock.advance(10 * 60_000 + 1000);
    expectEnvelope(await request(app).post("/api/auth/signin/verify-code").send({ challenge: data.challenge, code }), 400, "CODE_EXPIRED");
  });

  it("sends a new code at most once a minute, and the old code stops working", async () => {
    const { data, code } = await passwordStep();
    const early = await request(app).post("/api/auth/signin/resend-code").send({ challenge: data.challenge });
    expect(expectEnvelope(early, 429, "RATE_LIMITED").retry_after).toBeGreaterThan(0);

    clock.advance(61_000);
    const before = mailsTo(email).length;
    expectEnvelope(await request(app).post("/api/auth/signin/resend-code").send({ challenge: data.challenge }), 200);
    const fresh = String((await waitForMail(email, before)).context.code);
    if (fresh !== code) {
      expectEnvelope(await request(app).post("/api/auth/signin/verify-code").send({ challenge: data.challenge, code }), 400, "CODE_WRONG");
    }
    expectEnvelope(await request(app).post("/api/auth/signin/verify-code").send({ challenge: data.challenge, code: fresh }), 200);
  });

  it("refuses a malformed challenge or code before looking anything up", async () => {
    expectEnvelope(await request(app).post("/api/auth/signin/verify-code").send({ challenge: "short", code: "123456" }), 400);
    expectEnvelope(await request(app).post("/api/auth/signin/verify-code").send({ challenge: "a".repeat(43), code: "12345" }), 400);
    expectEnvelope(await request(app).post("/api/auth/signin/verify-code").send({ challenge: "a".repeat(43), code: "123456" }), 400, "CODE_EXPIRED");
  });

  it("leaves desktop and website sign-in without a code", async () => {
    expectEnvelope(await desktopSignin(app, email, PASSWORD), 200);
    const web = await request(app).post("/api/auth/signin").send({ email, password: PASSWORD });
    expect(expectEnvelope(web, 200).access_token).toEqual(expect.any(String));
  });
});

// ------------------------------------------------------------------ sign-ups waiting for approval

describe("sign-ups wait for an admin's approval", () => {
  let admin: SignedInAdmin;
  const asAdmin = () => ({
    get: (p: string) => request(app).get(p).set(bearer(admin.accessToken)),
    put: (p: string, body: object) => request(app).put(p).set(bearer(admin.accessToken)).send(body),
  });
  const rowFor = async (email: string, status?: string) => {
    const q = new URLSearchParams({ search: email, ...(status ? { status } : {}) });
    const data = expectEnvelope(await asAdmin().get(`${USERS}?${q}`), 200);
    return data.users.find((u: any) => u.email === email);
  };

  beforeAll(async () => {
    admin = await makeAdmin(app);
  });

  it("tells every admin when someone confirms their email, with a link to the people waiting", async () => {
    const email = uniqueEmail("newcomer");
    expectEnvelope(await signup(app, email, { first_name: "Asha", last_name: "Rao" }), 202);
    const before = mailsTo(admin.email).length;
    // Not at sign-up: only a confirmed address reaches the admins.
    await settle();
    expect(mailsTo(admin.email).length).toBe(before);
    expect((await rowFor(email))?.status).toBe("unconfirmed");

    const verify = await request(app).post("/api/auth/verify-email").send({ token: tokenFrom(await waitForMail(email)) });
    expectEnvelope(verify, 200);
    const notice = await waitForMail(admin.email, before);
    expect(notice.subject).toBe("New sign-up waiting for approval");
    expect(notice.context.message).toContain(email);
    expect(notice.context.buttonLink).toBe(`${envs.ADMIN_PANEL_URL}/users?status=pending`);
    expect((await rowFor(email, "pending"))?.status).toBe("pending");
  });

  it("keeps them out of the desktop app until approved, then emails them once", async () => {
    const email = await signupAndVerify(app, uniqueEmail("waiting"));
    expectEnvelope(await desktopSignin(app, email, PASSWORD), 403, "DESKTOP_ACCESS_REQUIRED");
    const web = await login(app, email);
    expect(expectEnvelope(await request(app).get("/api/user/self").set(bearer(web.accessToken)), 200).desktop_access).toBe("waiting");

    const row = await rowFor(email, "pending");
    const before = mailsTo(email).length;
    const approved = expectEnvelope(await asAdmin().put(`${USERS}/${row.uuid}/desktop-access`, { enabled: true }), 200);
    expect(approved.user.status).toBe("active");
    const mail = await waitForMail(email, before);
    expect(mail.subject).toBe("You can now use MobPilot");
    expect(mail.context.temp_password).toBeUndefined();
    expect(mail.context.buttonLink).toBe(envs.DOWNLOAD_URL || `${envs.PUBLIC_WEB_URL}/download`);

    // Their own password works in the app; nothing was reset.
    expectEnvelope(await desktopSignin(app, email, PASSWORD), 200);
    expect(expectEnvelope(await request(app).get("/api/user/self").set(bearer(web.accessToken)), 200).desktop_access).toBe("approved");

    // Off and on again is not a new approval: no second email, and the status is "access off" meanwhile.
    expectEnvelope(await asAdmin().put(`${USERS}/${row.uuid}/desktop-access`, { enabled: false }), 200);
    expect((await rowFor(email))?.status).toBe("access_off");
    expect(expectEnvelope(await request(app).get("/api/user/self").set(bearer(web.accessToken)), 200).desktop_access).toBe("off");
    expectEnvelope(await asAdmin().put(`${USERS}/${row.uuid}/desktop-access`, { enabled: true }), 200);
    await settle();
    expect(mailsTo(email).filter((m) => m.subject === "You can now use MobPilot")).toHaveLength(1);
  });

  it("does not list people the admin added as waiting for approval", async () => {
    const email = uniqueEmail("added");
    const added = expectEnvelope(
      await request(app).post(USERS).set(bearer(admin.accessToken)).send({ first_name: "Added", email }),
      201
    );
    expect(added.user.status).not.toBe("pending");
    expect(await rowFor(email, "pending")).toBeUndefined();
  });
});

// ------------------------------------------------------------------ mail without Redis

describe("QUEUE_MODE=direct", () => {
  const saved = { mode: envs.QUEUE_MODE, delays: envs.QUEUE_DIRECT_RETRY_MS };
  const send = jest.mocked(sendMail);
  const mailJob = (to: string) => ({
    process: queueProcessList.SEND_MAIL,
    data: { email: to, subject: "Direct mail", context: { title: "Hello" }, templateName: "index" },
  });
  const logStatus = async (jobId: string) =>
    (await db.QueueLog.findOne({ where: { queue_id: queueLogId(queueListEnum.mailQueueList, jobId) } }))?.get("status");

  beforeAll(() => {
    inviteQueue.mockRestore();
    envs.QUEUE_MODE = "direct";
    envs.QUEUE_DIRECT_RETRY_MS = [0, 10, 20];
  });
  afterAll(() => {
    envs.QUEUE_MODE = saved.mode;
    envs.QUEUE_DIRECT_RETRY_MS = saved.delays;
    inviteQueue = captureQueue();
  });

  it("sends after the response and marks the job log done", async () => {
    const to = uniqueEmail("direct");
    const jobId = await queue.addQueue(queueListEnum.mailQueueList, mailJob(to));
    expect(jobId).toEqual(expect.any(String));
    await settleAfterResponse();
    expect(mailsTo(to)).toHaveLength(1);
    expect(await logStatus(jobId!)).toBe("SUCCESS");
  });

  it("tries again when sending fails, and marks the log failed only after the last try", async () => {
    const to = uniqueEmail("retry");
    send.mockRejectedValueOnce(new Error("SMTP down"));
    const once = await queue.addQueue(queueListEnum.mailQueueList, mailJob(to));
    await settleAfterResponse();
    expect(mailsTo(to)).toHaveLength(1);
    expect(await logStatus(once!)).toBe("SUCCESS");

    const never = uniqueEmail("never");
    send.mockRejectedValueOnce(new Error("SMTP down")).mockRejectedValueOnce(new Error("SMTP down")).mockRejectedValueOnce(new Error("SMTP down"));
    const failed = await queue.addQueue(queueListEnum.mailQueueList, mailJob(never));
    await settleAfterResponse();
    expect(mailsTo(never)).toHaveLength(0);
    expect(await logStatus(failed!)).toBe("FAILED");
  });

  it("refuses organization set-up jobs, which need the tenant worker", async () => {
    const jobId = await queue.addQueue(queueListEnum.tenantProvisioningQueue, { process: queueProcessList.PROVISION_TENANT, data: { organization_id: "x" } });
    expect(jobId).toBeUndefined();
  });

  it("does not mount /api/organizations without a queue worker", async () => {
    // Mounted (and signed-in only) in the normal app, so the 404 below is the missing mount.
    expect((await request(app).get("/api/organizations/all")).status).toBe(401);
    let routes: any;
    const saved = process.env.QUEUE_MODE;
    process.env.QUEUE_MODE = "direct";
    jest.isolateModules(() => {
      routes = require("../src/app").createApp();
    });
    process.env.QUEUE_MODE = saved;
    expectEnvelope(await request(routes).get("/api/organizations/all"), 404, "NOT_FOUND");
  });
});

// ------------------------------------------------------------------ rate limits in Postgres

describe("rate limits shared through Postgres", () => {
  it("counts hits from two separate instances together, per key, and starts over after the window", async () => {
    const prefix = `test/${randomUUID()}`;
    const a = new PostgresRateLimitStore(prefix);
    const b = new PostgresRateLimitStore(prefix);
    a.init({ windowMs: 1000 } as any);
    b.init({ windowMs: 1000 } as any);
    expect((await a.increment("10.0.0.1")).totalHits).toBe(1);
    expect((await b.increment("10.0.0.1")).totalHits).toBe(2);
    expect((await b.increment("10.0.0.2")).totalHits).toBe(1);
    await a.decrement("10.0.0.1");
    expect((await b.get("10.0.0.1"))?.totalHits).toBe(1);
    await new Promise((r) => setTimeout(r, 1100));
    expect(await a.get("10.0.0.1")).toBeUndefined();
    expect((await a.increment("10.0.0.1")).totalHits).toBe(1);
    await b.resetKey("10.0.0.1");
    expect(await a.get("10.0.0.1")).toBeUndefined();
  });

  it("limits a client across two app instances", async () => {
    const prefix = `test/${randomUUID()}`;
    const instance = () => {
      const one = express();
      one.get("/x", rateLimit({ windowMs: 60_000, limit: 2, store: new PostgresRateLimitStore(prefix), standardHeaders: "draft-8", legacyHeaders: false }), (_req, res) => {
        res.json({ ok: true });
      });
      return one;
    };
    const [first, second] = [instance(), instance()];
    expect((await request(first).get("/x")).status).toBe(200);
    expect((await request(second).get("/x")).status).toBe(200);
    expect((await request(first).get("/x")).status).toBe(429);
    expect((await request(second).get("/x")).status).toBe(429);
  });

  it("keeps the table small: ended windows go in the daily clean-up", async () => {
    await db.sequelize.query("INSERT INTO rate_limits (key, hits, reset_at) VALUES (:key, 3, now() - interval '2 days')", {
      replacements: { key: createHash("sha256").update(randomUUID()).digest("hex") },
    });
    expect(await pruneRateLimits()).toBeGreaterThanOrEqual(1);
  });
});

// ------------------------------------------------------------------ installers in Vercel Blob

/** An in-memory Blob store with the same answers the server relies on. */
const fakeBlobStore = () => {
  const files = new Map<string, { bytes: Buffer; uploadedAt: Date }>();
  const tokens: Array<Parameters<BlobStore["clientToken"]>[0]> = [];
  const STORE = "https://fakestore.public.blob.vercel-storage.com";
  const info = (pathname: string): BlobInfo => {
    const f = files.get(pathname)!;
    return { url: `${STORE}/${pathname}`, pathname, size: f.bytes.length, uploadedAt: f.uploadedAt };
  };
  const store: BlobStore = {
    clientToken: async (input) => {
      tokens.push(input);
      return `client-token-${tokens.length}`;
    },
    head: async (pathname) => (files.has(pathname) ? info(pathname) : null),
    open: async (url) => Readable.from([files.get(url.slice(STORE.length + 1))!.bytes]),
    del: async (urls) => {
      for (const u of urls) files.delete(u.slice(STORE.length + 1));
    },
    list: async (prefix) => [...files.keys()].filter((p) => p.startsWith(prefix)).map(info),
  };
  return { store, files, tokens, STORE, put: (pathname: string, bytes: Buffer, uploadedAt = new Date()) => files.set(pathname, { bytes, uploadedAt }) };
};

describe("RELEASE_STORAGE=blob", () => {
  const RELEASES = "/api/admin/releases";
  const releaseKey = generateKeyPairSync("ed25519");
  const saved = { storage: envs.RELEASE_STORAGE, token: envs.BLOB_READ_WRITE_TOKEN, keys: envs.RELEASE_PUBLIC_KEYS };
  const blob = fakeBlobStore();
  let admin: SignedInAdmin;
  let minor = 0;
  // Far above the versions other test files publish for this platform; removed in afterAll, because
  // a later file's lower versions would otherwise be "not newer".
  const nextVersion = () => `90.${++minor}.0`;

  const installer = () => Buffer.concat([Buffer.from("MZ", "latin1"), randomBytes(4094)]);
  const sha512 = (b: Buffer) => createHash("sha512").update(b).digest("hex");
  const signed = (version: string, bytes: Buffer) => {
    const manifest = JSON.stringify({
      v: 1, product: "mobpilot", platform: "win32", arch: "arm64", kind: "nsis", version,
      file: `MobPilot-Setup-${version}.exe`, size: bytes.length, sha512: sha512(bytes),
    });
    return { manifest, signature: sign(null, Buffer.from(manifest, "utf8"), releaseKey.privateKey).toString("base64") };
  };
  const post = (p: string, body?: object) => request(app).post(p).set(bearer(admin.accessToken)).send(body ?? {});
  const draft = async (version = nextVersion(), bytes = installer()) => {
    const release = expectEnvelope(await post(RELEASES, signed(version, bytes)), 201).release;
    return { release, bytes, version };
  };
  /** What the admin panel does: ask for a token, put the file into Blob, then say it is done. */
  const upload = async (uuid: string, bytes: Buffer) => {
    const ticket = expectEnvelope(await post(`${RELEASES}/${uuid}/upload-token`), 200).upload;
    blob.put(ticket.pathname, bytes);
    return { ticket, res: await post(`${RELEASES}/${uuid}/file/complete`, { pathname: ticket.pathname }) };
  };
  const ship = async () => {
    const d = await draft();
    expectEnvelope((await upload(d.release.uuid, d.bytes)).res, 200);
    expectEnvelope(await post(`${RELEASES}/${d.release.uuid}/publish`), 200);
    return d;
  };

  beforeAll(async () => {
    envs.RELEASE_STORAGE = "blob";
    envs.BLOB_READ_WRITE_TOKEN = "test-token";
    envs.RELEASE_PUBLIC_KEYS = releaseKey.publicKey.export({ format: "der", type: "spki" }).toString("base64");
    resetReleaseKeysForTests();
    setBlobStoreForTests(blob.store);
    admin = await makeAdmin(app);
  });
  afterAll(async () => {
    envs.RELEASE_STORAGE = saved.storage;
    envs.BLOB_READ_WRITE_TOKEN = saved.token;
    envs.RELEASE_PUBLIC_KEYS = saved.keys;
    resetReleaseKeysForTests();
    setBlobStoreForTests(null);
    await db.sequelize.query("DELETE FROM app_releases WHERE platform = 'win32' AND arch = 'arm64' AND version LIKE '90.%'");
  });

  it("tells the panel where installers go", async () => {
    const list = expectEnvelope(await request(app).get(RELEASES).set(bearer(admin.accessToken)), 200);
    expect(list).toMatchObject({ enabled: true, storage: "blob" });
  });

  it("gives an upload token for this release's path, signed size and installer type only, for an hour", async () => {
    const { release } = await draft();
    const now = Date.now();
    const ticket = expectEnvelope(await post(`${RELEASES}/${release.uuid}/upload-token`), 200).upload;
    expect(ticket.pathname).toMatch(new RegExp(`^releases/${release.uuid}/[A-Za-z0-9_-]{16}/${release.file_name.replace(/\./g, "\\.")}$`));
    expect(ticket.content_type).toBe("application/vnd.microsoft.portable-executable");
    const scope = blob.tokens.at(-1)!;
    expect(scope).toMatchObject({ pathname: ticket.pathname, maximumSizeInBytes: release.size_bytes, allowedContentTypes: [ticket.content_type] });
    expect(scope.validUntil).toBeGreaterThan(now + 59 * 60_000);
    expect(scope.validUntil).toBeLessThanOrEqual(Date.now() + 60 * 60_000);
    // Every request gets a fresh path, so a refused file is never served from a cache.
    const again = expectEnvelope(await post(`${RELEASES}/${release.uuid}/upload-token`), 200).upload;
    expect(again.pathname).not.toBe(ticket.pathname);
  });

  it("refuses the raw upload of the disk mode", async () => {
    const { release, bytes } = await draft();
    const res = await request(app).put(`${RELEASES}/${release.uuid}/file`).set(bearer(admin.accessToken)).set("Content-Type", "application/octet-stream").send(bytes);
    expectEnvelope(res, 409, "RELEASE_UPLOAD_DIRECT");
  });

  it("checks the file in Blob against the signed manifest and deletes one that does not match", async () => {
    const { release, bytes } = await draft();
    const other = await draft();

    // A path from another release's token.
    const foreign = expectEnvelope(await post(`${RELEASES}/${other.release.uuid}/upload-token`), 200).upload;
    blob.put(foreign.pathname, bytes);
    expectEnvelope(await post(`${RELEASES}/${release.uuid}/file/complete`, { pathname: foreign.pathname }), 400, "RELEASE_UPLOAD_INVALID");

    // Nothing arrived.
    const ticket = expectEnvelope(await post(`${RELEASES}/${release.uuid}/upload-token`), 200).upload;
    expectEnvelope(await post(`${RELEASES}/${release.uuid}/file/complete`, { pathname: ticket.pathname }), 400, "RELEASE_UPLOAD_INCOMPLETE");

    // Same size, other bytes: refused and deleted.
    const tampered = Buffer.from(bytes);
    tampered[100] ^= 0xff;
    blob.put(ticket.pathname, tampered);
    expectEnvelope(await post(`${RELEASES}/${release.uuid}/file/complete`, { pathname: ticket.pathname }), 400, "RELEASE_FILE_MISMATCH");
    expect(blob.files.has(ticket.pathname)).toBe(false);

    // Another size: refused before reading.
    const short = expectEnvelope(await post(`${RELEASES}/${release.uuid}/upload-token`), 200).upload;
    blob.put(short.pathname, bytes.subarray(0, 100));
    expectEnvelope(await post(`${RELEASES}/${release.uuid}/file/complete`, { pathname: short.pathname }), 400, "RELEASE_FILE_MISMATCH");
    expect(blob.files.has(short.pathname)).toBe(false);

    const good = await upload(release.uuid, bytes);
    expect(expectEnvelope(good.res, 200).release).toMatchObject({ uploaded: true, file_available: true });
    // No token for a draft that has its file, and a second file is refused and removed; the first stays.
    expectEnvelope(await post(`${RELEASES}/${release.uuid}/upload-token`), 409, "RELEASE_ALREADY_UPLOADED");
    const second = `releases/${release.uuid}/CCCCCCCCCCCCCCCC/${release.file_name}`;
    blob.put(second, bytes);
    expectEnvelope(await post(`${RELEASES}/${release.uuid}/file/complete`, { pathname: second }), 409, "RELEASE_ALREADY_UPLOADED");
    expect(blob.files.has(second)).toBe(false);
    expect(blob.files.has(good.ticket.pathname)).toBe(true);
  });

  it("offers the Blob address to apps and sends downloads there, never cached", async () => {
    const shipped = await ship();
    const url = `${blob.STORE}/${[...blob.files.keys()].find((p) => p.startsWith(`releases/${shipped.release.uuid}/`))}`;
    const offer = expectEnvelope(
      await request(app).get("/api/app/update").set("X-Client-Platform", "win32").set("X-Client-Arch", "arm64").set("X-Client-Version", "1.0.0"),
      200
    );
    expect(offer.release).toMatchObject({ version: shipped.version, download_url: url, download_path: `/api/app/releases/${shipped.release.uuid}/file` });

    const res = await request(app).get(`/api/app/releases/${shipped.release.uuid}/file`);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(`${url}?download=1`);
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("keeps only the latest file: publishing deletes the older one from Blob", async () => {
    const older = await ship();
    const olderPath = [...blob.files.keys()].find((p) => p.startsWith(`releases/${older.release.uuid}/`))!;
    const newer = await ship();
    expect(blob.files.has(olderPath)).toBe(false);
    expect([...blob.files.keys()].some((p) => p.startsWith(`releases/${newer.release.uuid}/`))).toBe(true);
    const was = expectEnvelope(await request(app).get(`${RELEASES}/${older.release.uuid}`).set(bearer(admin.accessToken)), 200).release;
    expect(was.file_available).toBe(false);
    expectEnvelope(await request(app).get(`/api/app/releases/${older.release.uuid}/file`), 404, "RELEASE_NOT_FOUND");
  });

  it("deletes a draft's files, finished or not", async () => {
    const { release, bytes } = await draft();
    const ticket = expectEnvelope(await post(`${RELEASES}/${release.uuid}/upload-token`), 200).upload;
    blob.put(ticket.pathname, bytes);
    expectEnvelope(await request(app).delete(`${RELEASES}/${release.uuid}`).set(bearer(admin.accessToken)), 200);
    expect([...blob.files.keys()].some((p) => p.startsWith(`releases/${release.uuid}/`))).toBe(false);
  });

  it("sweeps files no release points at once they are a day old", async () => {
    const live = await ship();
    const livePath = [...blob.files.keys()].find((p) => p.startsWith(`releases/${live.release.uuid}/`))!;
    const stale = `releases/${randomUUID()}/AAAAAAAAAAAAAAAA/MobPilot-Setup-1.0.0.exe`;
    const recent = `releases/${randomUUID()}/BBBBBBBBBBBBBBBB/MobPilot-Setup-1.0.1.exe`;
    blob.put(stale, installer(), new Date(Date.now() - 2 * 86_400_000));
    blob.put(recent, installer(), new Date(Date.now() - 3_600_000));
    const result = await cleanupReleases();
    expect(result.parts_removed).toBeGreaterThanOrEqual(1);
    expect(blob.files.has(stale)).toBe(false);
    expect(blob.files.has(recent)).toBe(true);
    expect(blob.files.has(livePath)).toBe(true);
  });
});

// ------------------------------------------------------------------ the daily clean-up route

describe("GET /api/internal/cleanup", () => {
  const saved = envs.CRON_SECRET;
  afterAll(() => {
    envs.CRON_SECRET = saved;
  });

  it("is not there without CRON_SECRET", async () => {
    envs.CRON_SECRET = "";
    expectEnvelope(await request(app).get("/api/internal/cleanup").set("Authorization", "Bearer anything"), 404, "NOT_FOUND");
  });

  it("runs only for the scheduler's secret", async () => {
    envs.CRON_SECRET = "a-cron-secret-of-enough-length";
    expectEnvelope(await request(app).get("/api/internal/cleanup"), 401, "UNAUTHENTICATED");
    expectEnvelope(await request(app).get("/api/internal/cleanup").set("Authorization", "Bearer wrong-secret-of-the-same-size"), 401, "UNAUTHENTICATED");
    expectEnvelope(await request(app).get("/api/internal/cleanup").set("Authorization", envs.CRON_SECRET), 401, "UNAUTHENTICATED");
    const done = expectEnvelope(await request(app).get("/api/internal/cleanup").set("Authorization", `Bearer ${envs.CRON_SECRET}`), 200);
    expect(done).toMatchObject({ failed: [], rate_limits_removed: expect.any(Number), sign_in_codes_removed: expect.any(Number) });
  });
});

afterAll(() => {
  // Nothing in this file may leave work running after the response.
  return settleAfterResponse().then(() => expect(mailbox.length).toBeGreaterThan(0));
});
