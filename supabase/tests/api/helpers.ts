import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash, createHmac, createPrivateKey, createPublicKey, randomBytes, randomUUID, sign, verify } from "node:crypto";
import postgres from "postgres";
import { expect } from "vitest";

/** Shared helpers of the end-to-end suite: HTTP calls, the database, Mailpit and test data. */

export const API = process.env.MOBPILOT_TEST_API ?? "http://127.0.0.1:54321/functions/v1/api";
export const WEB = "http://localhost:5500";
export const MAILPIT = "http://127.0.0.1:54324";
export const BLOB = "http://127.0.0.1:54399";
export const STORAGE = "http://127.0.0.1:54398";
export const PASSWORD = "Correct horse 42!";

export const keys: {
  permit: { private: string; public: string };
  release: { private: string; public: string };
  untrustedRelease: { private: string; public: string };
  proxySecret: string;
  cronSecret: string;
  blobToken: string;
} = JSON.parse(readFileSync(join(__dirname, ".keys.json"), "utf8"));

export const STORE_ID = keys.blobToken.split("_")[3];

/** The function's settings, as make-env.mjs wrote them. */
export const testEnv: Record<string, string> = Object.fromEntries(
  readFileSync(join(__dirname, ".env.test"), "utf8")
    .split(/\r?\n/)
    .filter((l) => l.includes("="))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
);

/** The local stack's database, as the postgres role (the same rights the function has). */
export const db = postgres("postgres://postgres:postgres@127.0.0.1:54322/postgres", { max: 2, onnotice: () => undefined });

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Background work (mail, invites) runs after the answer; give it a moment. */
export const settle = (ms = 1500) => sleep(ms);

/** A fresh visitor address per request (10.x.y.z), so per-address limits never leak between tests. */
export const newIp = () => `10.${[0, 0, 0].map(() => Math.floor(Math.random() * 254) + 1).join(".")}`;

/** Every limiter starts over (tests run one at a time, so no other test is counting). */
export const clearRateLimits = () => db`delete from rate_limits`;

export interface CallOptions {
  body?: unknown;
  rawBody?: string;
  contentType?: string;
  token?: string;
  cookie?: string;
  origin?: string | null;
  /** The visitor's address, passed the way Vercel passes it (x-vercel-forwarded-for). */
  ip?: string;
  /** Leave out the proxy headers (a direct call to the function). */
  direct?: boolean;
  headers?: Record<string, string>;
  redirect?: "follow" | "manual";
}

export interface Res {
  status: number;
  // deno-lint-ignore no-explicit-any
  body: any;
  headers: Headers;
  setCookies: string[];
}

export const call = async (method: string, path: string, opts: CallOptions = {}): Promise<Res> => {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (!opts.direct) {
    headers["x-mobpilot-proxy"] = keys.proxySecret;
    headers["x-vercel-forwarded-for"] = opts.ip ?? newIp();
  }
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.origin) headers.origin = opts.origin;
  let body: string | undefined;
  if (opts.rawBody !== undefined) {
    body = opts.rawBody;
    headers["content-type"] = opts.contentType ?? "application/json";
  } else if (opts.body !== undefined) {
    body = JSON.stringify(opts.body);
    headers["content-type"] = "application/json";
  }
  const res = await fetch(`${API}${path}`, { method, headers, body, redirect: opts.redirect ?? "follow" });
  const text = await res.text();
  let parsed: unknown = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    // not JSON
  }
  return { status: res.status, body: parsed, headers: res.headers, setCookies: res.headers.getSetCookie() };
};

export const get = (path: string, opts?: CallOptions) => call("GET", path, opts);
export const post = (path: string, body?: unknown, opts: CallOptions = {}) => call("POST", path, { ...opts, body: body ?? opts.body });

/** Checks the { meta, data } envelope and the headers every answer carries; returns data. */
export const envelope = (res: Res, status: number, code?: string) => {
  expect({ status: res.status, code: res.body?.meta?.code, message: res.body?.meta?.message }).toMatchObject({ status, ...(code ? { code } : {}) });
  expect(res.headers.get("content-type")).toContain("application/json");
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(res.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
  expect(Object.keys(res.body).sort()).toEqual(["data", "meta"]);
  expect(res.body.meta).toMatchObject({ success: status < 400, status });
  if (!code && status >= 400) expect(res.body.meta.code).toEqual(expect.any(String));
  return res.body.data;
};

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const REFRESH_TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** The account as the apps receive it: exactly these keys. */
// deno-lint-ignore no-explicit-any
export const expectUser = (u: any, options: { self?: boolean } = {}) => {
  expect(Object.keys(u).sort()).toEqual(
    [
      "created_at", "desktop_access", "email", "email_verified", "first_name", "last_name", "last_organization_uuid",
      "must_change_password", "name", "time_zone", "uuid",
      // /user/self also names the person's organization.
      ...(options.self ? ["organization"] : []),
    ].sort(),
  );
  expect(u.uuid).toMatch(UUID);
  expect(["approved", "waiting", "off"]).toContain(u.desktop_access);
  expect(typeof u.email).toBe("string");
  expect(typeof u.email_verified).toBe("boolean");
  expect(typeof u.must_change_password).toBe("boolean");
  expect(u.created_at).toMatch(ISO);
  if (!options.self) expect(u.last_organization_uuid).toBeNull();
  return u;
};

/** A sign-in answer: withRefresh for body-channel clients, withPermit for the desktop app. */
// deno-lint-ignore no-explicit-any
export const expectSession = (d: any, withRefresh: boolean, withPermit = false) => {
  const keys = ["access_token", "expires_in", "token_type", "user", ...(withRefresh ? ["refresh_token"] : []), ...(withPermit ? ["permit"] : [])].sort();
  expect(Object.keys(d).sort()).toEqual(keys);
  expect(d.token_type).toBe("Bearer");
  expect(d.expires_in).toBe(900);
  if (withRefresh) expect(d.refresh_token).toMatch(REFRESH_TOKEN);
  expectUser(d.user);
  return d;
};

// ------------------------------------------------------------------ tokens and time

const b64url = (value: unknown) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");

export const decodeJwt = (token: string) => JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));

/** An HS256 token signed with the function's secret (or another), for forged-token checks. */
export const signJwt = (claims: Record<string, unknown>, secret = testEnv.JWT_SECRET, alg = "HS256") => {
  const head = b64url({ alg, typ: "JWT" });
  const body = b64url(claims);
  if (alg === "none") return `${head}.${body}.`;
  return `${head}.${body}.${createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url")}`;
};

/** A token like the function's own, with chosen changes. */
export const accessTokenLike = (token: string, changes: Record<string, unknown> = {}, secret?: string, alg?: string) => {
  const now = Math.floor(Date.now() / 1000);
  return signJwt({ ...decodeJwt(token), iat: now, exp: now + 900, jti: randomUUID(), ...changes }, secret, alg);
};

/**
 * Moves a person's recorded times back, as if `seconds` had passed: link tokens, sign-in pauses,
 * refresh tokens and the "account exists" notice. The function compares against the clock, so
 * this is how the suite travels in time without waiting.
 */
export const travel = async (userId: string, seconds: number) => {
  const by = `${seconds} seconds`;
  await db`update email_tokens set created_at = created_at - ${by}::interval, expires_at = expires_at - ${by}::interval where user_id = ${userId}`;
  await db`update login_throttles set first_failed_at = first_failed_at - ${by}::interval,
             locked_until = locked_until - ${by}::interval where user_id = ${userId}`;
  await db`update users set signup_notice_at = signup_notice_at - ${by}::interval,
             temp_password_expires_at = temp_password_expires_at - ${by}::interval where id = ${userId}`;
  await db`update sign_in_codes set last_sent_at = last_sent_at - ${by}::interval, expires_at = expires_at - ${by}::interval,
             created_at = created_at - ${by}::interval where user_id = ${userId}`;
  await db`update refresh_tokens set used_at = used_at - ${by}::interval, expires_at = expires_at - ${by}::interval,
             created_at = created_at - ${by}::interval
           where session_id in (select id from user_sessions where user_id = ${userId})`;
  await db`update user_sessions set absolute_expires_at = absolute_expires_at - ${by}::interval where user_id = ${userId}`;
};

export const userIdOf = async (email: string): Promise<string> => {
  const [row] = await db`select id from users where email_normalized = ${email.trim().toLowerCase()} and deleted_at is null`;
  return String(row.id);
};

/** The value of a Set-Cookie for this name ("" when the answer clears it), or undefined. */
export const cookieValue = (res: Res, name: string): string | undefined => {
  const line = res.setCookies.find((c) => c.startsWith(`${name}=`));
  return line === undefined ? undefined : decodeURIComponent(line.slice(name.length + 1).split(";")[0]);
};
export const cookieLine = (res: Res, name: string) => res.setCookies.find((c) => c.startsWith(`${name}=`));

// ------------------------------------------------------------------ mail (Mailpit)

export interface Mail {
  ID: string;
  Subject: string;
  To: Array<{ Address: string }>;
  HTML: string;
  Text: string;
  Inline: Array<{ FileName: string; ContentID: string }>;
  Attachments: Array<{ FileName: string }>;
  Headers?: Record<string, string[]>;
}

/** Every mail to this address, oldest first. */
export const mailsTo = async (address: string): Promise<Array<{ ID: string; Subject: string; Created: string }>> => {
  const res = await fetch(`${MAILPIT}/api/v1/search?limit=200&query=${encodeURIComponent(`to:"${address}"`)}`);
  const json = (await res.json()) as { messages: Array<{ ID: string; Subject: string; Created: string; To: Array<{ Address: string }> }> };
  return json.messages
    .filter((m) => m.To.some((t) => t.Address.toLowerCase() === address.toLowerCase()))
    .sort((a, b) => a.Created.localeCompare(b.Created));
};

export const readMail = async (id: string): Promise<Mail> => (await fetch(`${MAILPIT}/api/v1/message/${id}`)).json() as Promise<Mail>;

/**
 * Waits for mail number `after + 1` to this address (counting only mails whose subject matches
 * `subject`, when given) and returns it in full.
 */
export const waitForMail = async (address: string, after = 0, timeoutMs = 20_000, subject?: RegExp): Promise<Mail> => {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const list = (await mailsTo(address)).filter((m) => !subject || subject.test(m.Subject));
    if (list.length > after) return readMail(list[after].ID);
    await sleep(300);
  }
  throw new Error(`no mail number ${after + 1}${subject ? ` matching ${subject}` : ""} for ${address} within ${timeoutMs} ms`);
};

const decodeEntities = (s: string) => s.replace(/&#x3D;/g, "=").replace(/&amp;/g, "&").replace(/&#x27;/g, "'").replace(/&quot;/g, '"');

/** The button link of a mail, with its entities decoded. */
export const buttonLink = (mail: Mail): string => {
  const links = [...mail.HTML.matchAll(/href="([^"]+)"/g)].map((m) => decodeEntities(m[1]));
  const link = links.find((l) => l.startsWith(WEB));
  if (!link) throw new Error(`no link to the website in "${mail.Subject}"`);
  return link;
};
export const tokenFrom = (mail: Mail) => buttonLink(mail).split("#token=")[1];
export const codeFrom = (mail: Mail) => mail.Subject.match(/^(\d{6}) /)![1];

// ------------------------------------------------------------------ people

export const uniqueEmail = (tag = "user") => `${tag}.${Date.now().toString(36)}${randomBytes(3).toString("hex")}@example.test`;

export const signup = (email: string, overrides: Record<string, unknown> = {}, opts: CallOptions = {}) =>
  post("/auth/signup", { first_name: "Test", last_name: "Person", email, password: PASSWORD, accept_terms: true, ...overrides }, opts);

export interface TestUser {
  email: string;
  id: string;
  uuid: string;
  password: string;
}

/**
 * A person made the way the website makes them (sign-up), then set up in the database: email
 * confirmed, desktop access, roles.
 */
export const createUser = async (
  options: { email?: string; verified?: boolean; desktop?: boolean; roles?: string[]; password?: string; firstName?: string } = {},
): Promise<TestUser> => {
  const email = options.email ?? uniqueEmail();
  const password = options.password ?? PASSWORD;
  envelope(await signup(email, { password, first_name: options.firstName ?? "Test" }), 202);
  // The verification email first, so later counts of this person's mail start from 1.
  await waitForMail(email);
  const [user] = await db`select id, uuid from users where email_normalized = ${email.trim().toLowerCase()} and deleted_at is null`;
  if (options.verified ?? true) await db`update users set email_verified_at = now(), is_verified = true where id = ${user.id}`;
  if (options.desktop) await db`update users set desktop_access = true, desktop_access_at = now() where id = ${user.id}`;
  for (const role of options.roles ?? []) {
    await db`insert into user_roles (user_id, role_id) select ${user.id}, id from roles where key = ${role} on conflict do nothing`;
  }
  return { email, id: String(user.id), uuid: user.uuid, password };
};

export interface Session {
  res: Res;
  // deno-lint-ignore no-explicit-any
  data: any;
  accessToken: string;
  refreshToken: string;
}

export const login = async (
  email: string,
  options: { client?: string; password?: string; ip?: string; extra?: Record<string, unknown>; expect?: number } = {},
): Promise<Session> => {
  const client = options.client ?? "web";
  const res = await post("/auth/signin", { email, password: options.password ?? PASSWORD, client, ...options.extra }, { ip: options.ip });
  const data = envelope(res, options.expect ?? 200);
  const refreshToken = data?.refresh_token ?? cookieValue(res, "mp_rt") ?? "";
  return { res, data, accessToken: data?.access_token, refreshToken };
};

/** Admin sign-in: the password, then the code from the email. Returns the admin token and cookie. */
const CODE_MAIL = /sign-in code$/;

export const adminLogin = async (email: string, password = PASSWORD, ip = newIp()) => {
  const before = (await mailsTo(email)).filter((m) => CODE_MAIL.test(m.Subject)).length;
  const first = await post("/auth/signin", { email, password, client: "admin_web" }, { ip });
  const challenge = envelope(first, 200).challenge as string;
  const code = codeFrom(await waitForMail(email, before, 20_000, CODE_MAIL));
  const res = await post("/auth/signin/verify-code", { challenge, code }, { ip });
  const data = envelope(res, 200);
  return { res, data, accessToken: data.access_token as string, cookie: cookieValue(res, "mp_admin_rt")!, challenge };
};

export const createAdmin = async (role: "super_admin" | "admin" = "super_admin") => {
  const user = await createUser({ roles: [role], email: uniqueEmail(role.replace("_", "")) });
  const session = await adminLogin(user.email);
  return { ...user, token: session.accessToken, cookie: session.cookie };
};
export type Admin = Awaited<ReturnType<typeof createAdmin>>;

/** Calls as a signed-in admin. */
export const as = (admin: { token: string }) => ({
  get: (path: string) => call("GET", path, { token: admin.token }),
  post: (path: string, body?: unknown) => call("POST", path, { token: admin.token, body: body ?? {} }),
  patch: (path: string, body: unknown) => call("PATCH", path, { token: admin.token, body }),
  put: (path: string, body: unknown) => call("PUT", path, { token: admin.token, body }),
  delete: (path: string) => call("DELETE", path, { token: admin.token }),
});

/** The temporary password in an invite email. */
export const tempPasswordFrom = (mail: Mail) => {
  const m = /monospace;[^>]*>([A-Za-z0-9]{14})<\/td>/.exec(mail.HTML);
  if (!m) throw new Error(`no temporary password in "${mail.Subject}"`);
  return m[1];
};

/** Signs in to the desktop app the way MobPilot does. */
export const desktopSignin = (email: string, password: string, extra: Record<string, unknown> = {}) =>
  post("/auth/signin", { email, password, client: "desktop", device_name: "QA-PC-07", client_platform: "win32", client_version: "4.1.0", ...extra });
export const desktopRefresh = (refreshToken: string) => post("/auth/refresh-token", { client: "desktop", refresh_token: refreshToken });

export const auditActions = async (targetUuid: string): Promise<string[]> =>
  (await db`select action from audit_logs where chain_key = 'platform' and target_uuid = ${targetUuid} order by id`).map((r) => r.action);

// ------------------------------------------------------------------ keys and files

/** Verifies a permit with the test permit key and returns its payload. */
export const readPermit = (permit: string) => {
  const [body, signature] = permit.split(".");
  const key = createPublicKey({ key: Buffer.from(keys.permit.public, "base64"), format: "der", type: "spki" });
  const ok = verify(null, Buffer.from(body, "utf8"), key, Buffer.from(signature, "base64url"));
  return { ok, payload: JSON.parse(Buffer.from(body, "base64url").toString("utf8")) };
};

export const kidOf = (spkiB64: string) => createHash("sha256").update(Buffer.from(spkiB64, "base64")).digest("hex").slice(0, 16);

/** Installer-like bytes: the right first bytes for the kind, then random data. */
export const installerBytes = (kind: "nsis" | "deb", size = 4096) => {
  const head = kind === "nsis" ? Buffer.from("MZ") : Buffer.concat([Buffer.from("!<arch>\n"), Buffer.from("debian-binary")]);
  return Buffer.concat([head, randomBytes(size - head.length)]);
};

export const sha512 = (data: Buffer) => createHash("sha512").update(data).digest("hex");

/** A signed manifest, as scripts/release-sign.mjs writes it. */
export const signedManifest = (
  fields: { platform?: string; arch?: string; kind?: string; version: string; size: number; sha512: string; [k: string]: unknown },
  privateKey = keys.release.private,
) => {
  const platform = fields.platform ?? "win32";
  const manifest = JSON.stringify({
    v: 1,
    product: "mobpilot",
    platform,
    arch: fields.arch ?? "x64",
    kind: fields.kind ?? (platform === "win32" ? "nsis" : "deb"),
    file: platform === "win32" ? `MobPilot-Setup-${fields.version}.exe` : `mobpilot_${fields.version}_amd64.deb`,
    ...fields,
  });
  const key = createPrivateKey({ key: Buffer.from(privateKey, "base64"), format: "der", type: "pkcs8" });
  return { manifest, signature: sign(null, Buffer.from(manifest, "utf8"), key).toString("base64") };
};

// ------------------------------------------------------------------ fake Blob store

export const blobState = async () =>
  (await fetch(`${BLOB}/__test/state`)).json() as Promise<{
    files: Array<{ url: string; pathname: string; size: number }>;
    deleted: string[];
    calls: Array<{ method: string; path: string; auth?: string; version?: string; store?: string }>;
  }>;

export const putBlob = async (pathname: string, data: Buffer, ageMs = 0) => {
  const res = await fetch(`${BLOB}/__test/put/${encodeURIComponent(pathname)}?age_ms=${ageMs}`, { method: "PUT", body: data });
  return res.json() as Promise<{ url: string; pathname: string }>;
};

export const resetBlob = () => fetch(`${BLOB}/__test/reset`, { method: "POST" });

/** Version numbers no other test file uses: each file publishes on its own (platform, version) range. */
export const uniqueVersion = (major: number) => `${major}.${Math.floor(Date.now() / 1000) % 100000}.${Math.floor(Math.random() * 1000)}`;
