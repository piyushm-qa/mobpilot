import request, { Response } from "supertest";
import { createApp } from "../../src/app";
import { mailbox, SentMail } from "./recorders";

export const WEB = "http://localhost:5500";
export const PASSWORD = "correct horse battery staple";

let counter = 0;
export const uniqueEmail = (tag = "user") => `${tag}.${Date.now().toString(36)}.${++counter}@example.test`;

export const makeApp = () => createApp();
export type App = ReturnType<typeof createApp>;

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

/** Mail is queued after the response (setImmediate); wait briefly for it. */
export const waitForMail = async (to: string, previousCount = 0, timeoutMs = 2000): Promise<SentMail> => {
  const started = Date.now();
  for (;;) {
    const mails = mailbox.filter((m) => m.to === to);
    if (mails.length > previousCount) return mails[mails.length - 1];
    if (Date.now() - started > timeoutMs) throw new Error(`no email sent to ${to}`);
    await new Promise((r) => setTimeout(r, 10));
  }
};

export const mailsTo = (to: string) => mailbox.filter((m) => m.to === to);
/** Gives queued work (setImmediate) a chance to run before asserting that nothing was sent. */
export const settle = () => new Promise((r) => setTimeout(r, 50));

export const tokenFrom = (mail: SentMail): string => {
  const link = String(mail.context.buttonLink ?? "");
  const m = /#token=([A-Za-z0-9_-]+)/.exec(link);
  if (!m) throw new Error(`no token in email "${mail.subject}"`);
  return m[1];
};

export const refreshCookie = (res: Response): string | undefined => {
  const raw = ([] as string[]).concat((res.headers["set-cookie"] as any) ?? []);
  const cookie = raw.find((c) => c.startsWith("mp_rt="));
  return cookie ? cookie.split(";")[0].slice("mp_rt=".length) : undefined;
};

export const signup = (app: App, email: string, overrides: Record<string, unknown> = {}) =>
  request(app).post("/api/auth/signup").send({ first_name: "Test", last_name: "User", email, password: PASSWORD, accept_terms: true, ...overrides });

export const signupAndVerify = async (app: App, email = uniqueEmail()): Promise<string> => {
  const s = await signup(app, email);
  if (s.status !== 202) throw new Error(`signup failed: ${s.status} ${JSON.stringify(s.body)}`);
  const mail = await waitForMail(email);
  const v = await request(app).post("/api/auth/verify-email").send({ token: tokenFrom(mail) });
  if (v.status !== 200) throw new Error(`verify failed: ${v.status} ${JSON.stringify(v.body)}`);
  return email;
};

export const login = async (app: App, email: string, password = PASSWORD) => {
  const r = await request(app).post("/api/auth/signin").send({ email, password });
  if (r.status !== 200) throw new Error(`login failed: ${r.status} ${JSON.stringify(r.body)}`);
  return { accessToken: r.body.data.access_token as string, cookie: refreshCookie(r)! };
};

export const verifiedUser = async (app: App) => {
  const email = await signupAndVerify(app);
  return { email, ...(await login(app, email)) };
};

// ---------------------------------------------------------------- contracts (exact key sets)

/** Every response is the envelope; errors carry a stable code. */
export const expectEnvelope = (res: Response, status: number, code?: string) => {
  expect(res.status).toBe(status);
  expect(res.headers["content-type"]).toContain("application/json");
  expect(res.headers["cache-control"]).toBe("no-store");
  expect(res.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
  expect(Object.keys(res.body).sort()).toEqual(["data", "meta"]);
  expect(res.body.meta.status).toBe(status);
  expect(res.body.meta.success).toBe(status < 400);
  if (code) expect(res.body.meta.code).toBe(code);
  return res.body.data;
};

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export const expectUser = (u: any) => {
  expect(Object.keys(u).sort()).toEqual(
    [
      "created_at", "desktop_access", "email", "email_verified", "first_name", "last_name", "last_organization_uuid",
      "must_change_password", "name", "time_zone", "uuid",
    ].sort()
  );
  expect(u.uuid).toMatch(UUID);
  expect(["approved", "waiting", "off"]).toContain(u.desktop_access);
  expect(typeof u.email).toBe("string");
  expect(typeof u.email_verified).toBe("boolean");
  expect(typeof u.must_change_password).toBe("boolean");
  expect(u.created_at).toMatch(ISO);
  expect(u.last_organization_uuid === null || UUID.test(u.last_organization_uuid)).toBe(true);
  return u;
};

export const expectOrganization = (o: any) => {
  expect(Object.keys(o).sort()).toEqual(
    ["created_at", "name", "provisioning_status", "role", "slug", "status", "time_zone", "trial_days_left", "trial_ends_at", "uuid"].sort()
  );
  expect(o.uuid).toMatch(UUID);
  expect(["trial", "active", "past_due", "read_only", "suspended", "deleted"]).toContain(o.status);
  expect(["owner", "admin", "qa_lead", "qa_tester", "viewer"]).toContain(o.role);
  expect(["pending", "running", "ready", "failed"]).toContain(o.provisioning_status);
  expect(o.trial_ends_at === null || ISO.test(o.trial_ends_at)).toBe(true);
  expect(o.trial_days_left === null || Number.isInteger(o.trial_days_left)).toBe(true);
  return o;
};

/** withPermit: the desktop client also gets the signed permit (null without a permit key). */
export const expectSession = (d: any, withRefresh: boolean, withPermit = false) => {
  const keys = [
    "access_token", "expires_in", "token_type", "user", ...(withRefresh ? ["refresh_token"] : []), ...(withPermit ? ["permit"] : []),
  ].sort();
  expect(Object.keys(d).sort()).toEqual(keys);
  expect(d.token_type).toBe("Bearer");
  expect(d.expires_in).toBe(900);
  expectUser(d.user);
  return d;
};
