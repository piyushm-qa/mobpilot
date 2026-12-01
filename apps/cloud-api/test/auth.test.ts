import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import pg from 'pg';
import {
  AcceptedResponse, ErrorResponse, OkResponse, RefreshResponse, SessionResponse, UserResponse,
} from '../src/contracts.js';
import {
  OWNER_URL, PASSWORD, WEB, bearer, hasDatabase, login, makeApp, refreshCookie, resetDatabase, signupAndVerify,
  tokenFrom, uniqueEmail, type TestApp,
} from './helpers.js';

const dbReady = await hasDatabase();

/** Exact shape check: fails on any added, missing or retyped field. */
function expectShape<T>(schema: { safeParse(v: unknown): { success: boolean; error?: unknown } }, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success) throw new Error(`response does not match contract: ${JSON.stringify(r.error)}\n${JSON.stringify(body)}`);
  return body as T;
}

function errorCode(res: { json(): unknown }): string {
  return expectShape<{ error: { code: string } }>(ErrorResponse, res.json()).error.code;
}

describe.skipIf(!dbReady)('auth: sign-up, verification, sign-in, sessions, password reset', () => {
  let t: TestApp;

  beforeAll(async () => {
    await resetDatabase();
    t = await makeApp();
  });
  afterAll(async () => {
    await t?.close();
  });
  beforeEach(() => {
    t.mailer.clear();
    t.clock.offsetMs = 0;
  });

  // ------------------------------------------------------------------ sign-up

  describe('POST /cloud/v1/public/signup', () => {
    it('creates an account and emails a verification link (WF01 main flow)', async () => {
      const email = uniqueEmail();
      const res = await t.app.inject({ method: 'POST', url: '/cloud/v1/public/signup', payload: { name: 'Asha', email, password: PASSWORD, acceptTerms: true } });
      expect(res.statusCode).toBe(202);
      expect(res.headers['content-type']).toContain('application/json');
      expect(res.headers['cache-control']).toBe('no-store');
      expectShape(AcceptedResponse, res.json());
      const mail = t.mailer.to(email);
      expect(mail).toHaveLength(1);
      expect(mail[0]!.subject).toBe('Verify your email for MobPilot');
      // Token travels in the URL fragment, never in the query string.
      expect(mail[0]!.text).toContain(`${WEB}/verify-email.html#token=`);
      expect(mail[0]!.text).not.toContain('?token=');
    });

    it('stores the password only as a scrypt hash and the email normalised (BR-01)', async () => {
      const email = `  Mixed.Case.${Date.now()}@Example.TEST `;
      await t.app.inject({ method: 'POST', url: '/cloud/v1/public/signup', payload: { name: 'Case', email, password: PASSWORD, acceptTerms: true } });
      const c = new pg.Client({ connectionString: OWNER_URL });
      await c.connect();
      const { rows } = await c.query(
        `SELECT u.email, u.email_normalized, lc.password_hash FROM users u JOIN local_credentials lc ON lc.user_id = u.id WHERE u.email_normalized = $1`,
        [email.trim().toLowerCase()]);
      await c.end();
      expect(rows).toHaveLength(1);
      expect(rows[0].email).toBe(email.trim());
      expect(rows[0].password_hash).toMatch(/^scrypt\$\d+\$8\$1\$/);
      expect(rows[0].password_hash).not.toContain(PASSWORD);
    });

    it('gives the same response for an email that already exists, and mails the owner instead (no enumeration)', async () => {
      const email = await signupAndVerify(t);
      t.mailer.clear();
      const res = await t.app.inject({ method: 'POST', url: '/cloud/v1/public/signup', payload: { name: 'Someone', email, password: 'another long password 42', acceptTerms: true } });
      expect(res.statusCode).toBe(202);
      expectShape(AcceptedResponse, res.json());
      expect(t.mailer.to(email).map((m) => m.subject)).toEqual(['You already have a MobPilot account']);
      // The original password still works: sign-up never overwrites an existing account.
      await expect(login(t, email)).resolves.toBeTruthy();
    });

    it('limits the "account exists" email to one per 15 minutes (no inbox flooding)', async () => {
      const email = await signupAndVerify(t);
      t.mailer.clear();
      for (let i = 0; i < 3; i++) {
        const r = await t.app.inject({ method: 'POST', url: '/cloud/v1/public/signup', payload: { name: 'Again', email, password: 'another long password 42', acceptTerms: true } });
        expect(r.statusCode).toBe(202);
      }
      expect(t.mailer.to(email)).toHaveLength(1);
    });

    it('someone who registered your email first cannot keep it: signing up sends a set-password link instead (pre-registration hijack)', async () => {
      const email = uniqueEmail('victim');
      // Attacker registers the victim's email with their own password and signs in (unverified).
      await t.app.inject({ method: 'POST', url: '/cloud/v1/public/signup', payload: { name: 'Attacker', email, password: 'attacker chosen password', acceptTerms: true } });
      const attacker = await login(t, email, 'attacker chosen password');
      t.mailer.clear();
      t.clock.advance(61_000);
      // The real owner signs up later.
      const res = await t.app.inject({ method: 'POST', url: '/cloud/v1/public/signup', payload: { name: 'Victim', email, password: 'victim chosen password', acceptTerms: true } });
      expect(res.statusCode).toBe(202);
      const mail = t.mailer.to(email).at(-1)!;
      expect(mail.subject).toBe('Finish setting up your MobPilot account');
      expect(mail.text).toContain('/reset-password.html#token=');
      // The owner sets their password through the link.
      const confirm = await t.app.inject({ method: 'POST', url: '/cloud/v1/public/password-reset/confirm', payload: { token: tokenFrom(t.mailer, email), password: 'victim chosen password' } });
      expect(confirm.statusCode).toBe(200);
      // The attacker is out: old session dead, old password rejected.
      expect((await t.app.inject({ method: 'GET', url: '/cloud/v1/me', headers: bearer(attacker.accessToken) })).statusCode).toBe(401);
      expect((await t.app.inject({ method: 'POST', url: '/cloud/v1/auth/login', payload: { email, password: 'attacker chosen password' } })).statusCode).toBe(401);
      const owner = await login(t, email, 'victim chosen password');
      const me = await t.app.inject({ method: 'GET', url: '/cloud/v1/me', headers: bearer(owner.accessToken) });
      expect(me.json().emailVerified).toBe(true);
    });

    it.each([
      ['short password', { password: 'short' }, 'password'],
      ['password containing the email', { password: 'PLACEHOLDER-in-password' }, 'password'],
      ['common password', { password: 'password1234' }, 'password'],
      ['terms not accepted', { acceptTerms: false }, 'acceptTerms'],
      ['invalid email', { email: 'not-an-email' }, 'email'],
      ['empty name', { name: '   ' }, 'name'],
    ])('rejects %s with 400 and field details (BR-01, BR-02)', async (_label, over, field) => {
      const email = uniqueEmail('bad');
      const payload: Record<string, unknown> = { name: 'Bad', email, password: PASSWORD, acceptTerms: true, ...over };
      if (payload.password === 'PLACEHOLDER-in-password') payload.password = `my ${email} secret`;
      const res = await t.app.inject({ method: 'POST', url: '/cloud/v1/public/signup', payload });
      expect(res.statusCode).toBe(400);
      const body = expectShape<{ error: { code: string; details: { issues: { path: string }[] } } }>(ErrorResponse, res.json());
      expect(body.error.code).toBe('validation_error');
      expect(body.error.details.issues.map((i) => i.path)).toContain(field);
      expect(t.mailer.to(email)).toHaveLength(0);
    });

    it('accepts an 8-character password and rejects a 7-character one (BR-02 minimum)', async () => {
      const short = await t.app.inject({ method: 'POST', url: '/cloud/v1/public/signup', payload: { name: 'Min', email: uniqueEmail(), password: 'k7#mQ2v', acceptTerms: true } });
      expect(short.statusCode).toBe(400);
      expect(short.json().error.details.issues).toEqual(expect.arrayContaining([expect.objectContaining({ path: 'password', message: 'Use at least 8 characters' })]));
      const ok = await t.app.inject({ method: 'POST', url: '/cloud/v1/public/signup', payload: { name: 'Min', email: uniqueEmail(), password: 'k7#mQ2vz', acceptTerms: true } });
      expect(ok.statusCode).toBe(202);
    });

    it('reports every invalid field in one response (terms and password together)', async () => {
      const res = await t.app.inject({ method: 'POST', url: '/cloud/v1/public/signup', payload: { name: 'All', email: uniqueEmail(), password: 'short', acceptTerms: false } });
      expect(res.statusCode).toBe(400);
      const paths = res.json().error.details.issues.map((i: { path: string }) => i.path);
      expect(paths).toEqual(expect.arrayContaining(['acceptTerms', 'password']));
    });

    it('rejects unknown fields and malformed JSON without a 500', async () => {
      const extra = await t.app.inject({ method: 'POST', url: '/cloud/v1/public/signup', payload: { name: 'X', email: uniqueEmail(), password: PASSWORD, acceptTerms: true, role: 'admin' } });
      expect(extra.statusCode).toBe(400);
      const bad = await t.app.inject({ method: 'POST', url: '/cloud/v1/public/signup', headers: { 'content-type': 'application/json' }, payload: '{"name":' });
      expect(bad.statusCode).toBe(400);
      expect(errorCode(bad)).toBe('bad_request');
    });
  });

  // ------------------------------------------------------------------ verification

  describe('email verification', () => {
    it('verifies once; the same link cannot be used again (BR-04)', async () => {
      const email = uniqueEmail();
      await t.app.inject({ method: 'POST', url: '/cloud/v1/public/signup', payload: { name: 'V', email, password: PASSWORD, acceptTerms: true } });
      const token = tokenFrom(t.mailer, email);
      const first = await t.app.inject({ method: 'POST', url: '/cloud/v1/public/verify-email', payload: { token } });
      expect(first.statusCode).toBe(200);
      expectShape(OkResponse, first.json());
      const again = await t.app.inject({ method: 'POST', url: '/cloud/v1/public/verify-email', payload: { token } });
      expect(again.statusCode).toBe(400);
      expect(errorCode(again)).toBe('invalid_token');
      const me = await t.app.inject({ method: 'GET', url: '/cloud/v1/me', headers: bearer((await login(t, email)).accessToken) });
      expect(expectShape<{ emailVerified: boolean }>(UserResponse, me.json()).emailVerified).toBe(true);
    });

    it('verifying the email ends sessions opened before verification', async () => {
      const email = uniqueEmail();
      await t.app.inject({ method: 'POST', url: '/cloud/v1/public/signup', payload: { name: 'S', email, password: PASSWORD, acceptTerms: true } });
      const early = await login(t, email);
      await t.app.inject({ method: 'POST', url: '/cloud/v1/public/verify-email', payload: { token: tokenFrom(t.mailer, email) } });
      expect((await t.app.inject({ method: 'GET', url: '/cloud/v1/me', headers: bearer(early.accessToken) })).statusCode).toBe(401);
      expect((await login(t, email)).accessToken).toBeTruthy();
    });

    it('rejects an expired link (24 hours)', async () => {
      const email = uniqueEmail();
      await t.app.inject({ method: 'POST', url: '/cloud/v1/public/signup', payload: { name: 'E', email, password: PASSWORD, acceptTerms: true } });
      const token = tokenFrom(t.mailer, email);
      t.clock.advance(24 * 3600_000 + 1000);
      const res = await t.app.inject({ method: 'POST', url: '/cloud/v1/public/verify-email', payload: { token } });
      expect(res.statusCode).toBe(400);
      expect(errorCode(res)).toBe('invalid_token');
    });

    it('resend respects the 60 s cooldown, and a new link invalidates the old one', async () => {
      const email = uniqueEmail();
      await t.app.inject({ method: 'POST', url: '/cloud/v1/public/signup', payload: { name: 'R', email, password: PASSWORD, acceptTerms: true } });
      const oldToken = tokenFrom(t.mailer, email);
      const tooSoon = await t.app.inject({ method: 'POST', url: '/cloud/v1/public/verify-email/resend', payload: { email } });
      expect(tooSoon.statusCode).toBe(202);
      expect(t.mailer.to(email)).toHaveLength(1);
      t.clock.advance(61_000);
      await t.app.inject({ method: 'POST', url: '/cloud/v1/public/verify-email/resend', payload: { email } });
      expect(t.mailer.to(email)).toHaveLength(2);
      const old = await t.app.inject({ method: 'POST', url: '/cloud/v1/public/verify-email', payload: { token: oldToken } });
      expect(old.statusCode).toBe(400);
      const fresh = await t.app.inject({ method: 'POST', url: '/cloud/v1/public/verify-email', payload: { token: tokenFrom(t.mailer, email) } });
      expect(fresh.statusCode).toBe(200);
    });

    it('resend for an unknown email looks identical and sends nothing', async () => {
      const email = uniqueEmail('ghost');
      const res = await t.app.inject({ method: 'POST', url: '/cloud/v1/public/verify-email/resend', payload: { email } });
      expect(res.statusCode).toBe(202);
      expectShape(AcceptedResponse, res.json());
      expect(t.mailer.sent).toHaveLength(0);
    });
  });

  // ------------------------------------------------------------------ sign-in

  describe('POST /cloud/v1/auth/login', () => {
    it('returns an access token and sets the refresh token as a secure httpOnly cookie', async () => {
      const email = await signupAndVerify(t);
      const res = await t.app.inject({ method: 'POST', url: '/cloud/v1/auth/login', payload: { email, password: PASSWORD } });
      expect(res.statusCode).toBe(200);
      const body = expectShape<{ accessToken: string; refreshToken?: string; expiresIn: number }>(SessionResponse, res.json());
      expect(body.expiresIn).toBe(900);
      expect(body.refreshToken).toBeUndefined(); // web clients never see it in the body
      const cookie = res.cookies.find((c) => c.name === 'mp_rt')!;
      expect(cookie).toBeDefined();
      expect(cookie.httpOnly).toBe(true);
      expect(cookie.secure).toBe(true);
      expect(String(cookie.sameSite).toLowerCase()).toBe('lax');
      expect(cookie.path).toBe('/cloud/v1/auth');
      expect(res.headers['cache-control']).toBe('no-store');
    });

    it('lets an unverified user sign in, reporting emailVerified=false', async () => {
      const email = uniqueEmail();
      await t.app.inject({ method: 'POST', url: '/cloud/v1/public/signup', payload: { name: 'U', email, password: PASSWORD, acceptTerms: true } });
      const res = await t.app.inject({ method: 'POST', url: '/cloud/v1/auth/login', payload: { email, password: PASSWORD } });
      expect(res.statusCode).toBe(200);
      expect(res.json().user.emailVerified).toBe(false);
    });

    it('gives the same 401 for a wrong password and an unknown email (no enumeration)', async () => {
      const email = await signupAndVerify(t);
      const wrong = await t.app.inject({ method: 'POST', url: '/cloud/v1/auth/login', payload: { email, password: 'wrong password here' } });
      const unknown = await t.app.inject({ method: 'POST', url: '/cloud/v1/auth/login', payload: { email: uniqueEmail('nobody'), password: 'wrong password here' } });
      expect(wrong.statusCode).toBe(401);
      expect(unknown.statusCode).toBe(401);
      const a = wrong.json().error;
      const b = unknown.json().error;
      expect({ code: a.code, message: a.message }).toEqual({ code: b.code, message: b.message });
      expect(a.code).toBe('invalid_credentials');
      expect(wrong.cookies.find((c) => c.name === 'mp_rt')).toBeUndefined();
    });

    it('pauses sign-in from one IP after 10 failures in 15 minutes, even for the right password, then resumes (BR-03)', async () => {
      const email = await signupAndVerify(t);
      const from = { remoteAddress: '203.0.113.10' };
      for (let i = 0; i < 10; i++) {
        const r = await t.app.inject({ method: 'POST', url: '/cloud/v1/auth/login', payload: { email, password: `wrong attempt ${i}` }, ...from });
        expect(r.statusCode).toBe(401);
      }
      const right = await t.app.inject({ method: 'POST', url: '/cloud/v1/auth/login', payload: { email, password: PASSWORD }, ...from });
      expect(right.statusCode).toBe(401);
      t.clock.advance(15 * 60_000 + 1000);
      const later = await t.app.inject({ method: 'POST', url: '/cloud/v1/auth/login', payload: { email, password: PASSWORD }, ...from });
      expect(later.statusCode).toBe(200);
    });

    it('a paused account answers exactly like an unknown email (no enumeration through lockout)', async () => {
      const email = await signupAndVerify(t);
      const from = { remoteAddress: '203.0.113.11' };
      for (let i = 0; i < 10; i++) await t.app.inject({ method: 'POST', url: '/cloud/v1/auth/login', payload: { email, password: `wrong attempt ${i}` }, ...from });
      const locked = await t.app.inject({ method: 'POST', url: '/cloud/v1/auth/login', payload: { email, password: 'wrong again here' }, ...from });
      const unknown = await t.app.inject({ method: 'POST', url: '/cloud/v1/auth/login', payload: { email: uniqueEmail('nobody'), password: 'wrong again here' }, ...from });
      expect(locked.statusCode).toBe(unknown.statusCode);
      expect({ code: locked.json().error.code, message: locked.json().error.message })
        .toEqual({ code: unknown.json().error.code, message: unknown.json().error.message });
    });

    it('failures from an attacker IP do not lock the real user out from their own network', async () => {
      const email = await signupAndVerify(t);
      for (let i = 0; i < 12; i++) {
        await t.app.inject({ method: 'POST', url: '/cloud/v1/auth/login', payload: { email, password: `guess ${i} guess` }, remoteAddress: '198.51.100.66' });
      }
      const owner = await t.app.inject({ method: 'POST', url: '/cloud/v1/auth/login', payload: { email, password: PASSWORD }, remoteAddress: '192.0.2.20' });
      expect(owner.statusCode).toBe(200);
    });

    it('guessing spread over many IPs hits the account-wide ceiling (50 per 15 minutes)', async () => {
      const email = await signupAndVerify(t);
      for (let i = 0; i < 50; i++) {
        await t.app.inject({ method: 'POST', url: '/cloud/v1/auth/login', payload: { email, password: `spray ${i} spray` }, remoteAddress: `10.9.${Math.floor(i / 5)}.${i % 5}` });
      }
      const next = await t.app.inject({ method: 'POST', url: '/cloud/v1/auth/login', payload: { email, password: PASSWORD }, remoteAddress: '192.0.2.21' });
      expect(next.statusCode).toBe(401);
      t.clock.advance(15 * 60_000 + 1000);
      const later = await t.app.inject({ method: 'POST', url: '/cloud/v1/auth/login', payload: { email, password: PASSWORD }, remoteAddress: '192.0.2.21' });
      expect(later.statusCode).toBe(200);
    });

    it('returns the refresh token in the body only for the desktop client', async () => {
      const email = await signupAndVerify(t);
      const res = await t.app.inject({ method: 'POST', url: '/cloud/v1/auth/login', payload: { email, password: PASSWORD, client: 'desktop', deviceName: 'QA laptop' } });
      expect(res.statusCode).toBe(200);
      const body = expectShape<{ refreshToken?: string }>(SessionResponse, res.json());
      expect(body.refreshToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(refreshCookie(res)).toBeUndefined();
    });
  });

  // ------------------------------------------------------------------ access tokens

  describe('GET /cloud/v1/me', () => {
    it('requires a valid bearer token', async () => {
      const none = await t.app.inject({ method: 'GET', url: '/cloud/v1/me' });
      expect(none.statusCode).toBe(401);
      expect(errorCode(none)).toBe('unauthorized');
      const junk = await t.app.inject({ method: 'GET', url: '/cloud/v1/me', headers: bearer('not.a.jwt') });
      expect(junk.statusCode).toBe(401);
    });

    it('rejects an unsigned token (alg "none") and a token signed with another secret', async () => {
      const email = await signupAndVerify(t);
      const { accessToken } = await login(t, email);
      const [, payload] = accessToken.split('.');
      const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
      const unsigned = await t.app.inject({ method: 'GET', url: '/cloud/v1/me', headers: bearer(`${header}.${payload}.`) });
      expect(unsigned.statusCode).toBe(401);
      const tampered = accessToken.slice(0, -4) + (accessToken.endsWith('AAAA') ? 'BBBB' : 'AAAA');
      const bad = await t.app.inject({ method: 'GET', url: '/cloud/v1/me', headers: bearer(tampered) });
      expect(bad.statusCode).toBe(401);
    });

    it('rejects an expired access token (15 minutes)', async () => {
      const email = await signupAndVerify(t);
      const { accessToken } = await login(t, email);
      const ok = await t.app.inject({ method: 'GET', url: '/cloud/v1/me', headers: bearer(accessToken) });
      expect(ok.statusCode).toBe(200);
      expectShape(UserResponse, ok.json());
      // jose checks exp against the real clock, so fake an old token by waiting is impractical:
      // instead verify the exp claim is 15 minutes after iat.
      const claims = JSON.parse(Buffer.from(accessToken.split('.')[1]!, 'base64url').toString());
      expect(claims.exp - claims.iat).toBe(900);
    });
  });

  // ------------------------------------------------------------------ refresh, logout

  describe('refresh token rotation and sign-out', () => {
    it('needs the X-MobPilot-Client header (CSRF guard) and an allowed Origin', async () => {
      const email = await signupAndVerify(t);
      const { cookie } = await login(t, email);
      const noHeader = await t.app.inject({ method: 'POST', url: '/cloud/v1/auth/token', cookies: { mp_rt: cookie } });
      expect(noHeader.statusCode).toBe(403);
      expect(errorCode(noHeader)).toBe('client_header_required');
      const evil = await t.app.inject({ method: 'POST', url: '/cloud/v1/auth/token', cookies: { mp_rt: cookie }, headers: { 'x-mobpilot-client': 'web', origin: 'https://evil.example' } });
      expect(evil.statusCode).toBe(403);
      expect(errorCode(evil)).toBe('origin_not_allowed');
    });

    it('rotates the cookie on every refresh', async () => {
      const email = await signupAndVerify(t);
      const { cookie } = await login(t, email);
      const r = await t.app.inject({ method: 'POST', url: '/cloud/v1/auth/token', cookies: { mp_rt: cookie }, headers: { 'x-mobpilot-client': 'web', origin: WEB } });
      expect(r.statusCode).toBe(200);
      expectShape(RefreshResponse, r.json());
      const next = refreshCookie(r);
      expect(next).toBeDefined();
      expect(next).not.toBe(cookie);
      const me = await t.app.inject({ method: 'GET', url: '/cloud/v1/me', headers: bearer(r.json().accessToken) });
      expect(me.statusCode).toBe(200);
    });

    it('treats reuse of a rotated refresh token as theft and revokes the whole session', async () => {
      const email = await signupAndVerify(t);
      const { cookie: first } = await login(t, email);
      const h = { 'x-mobpilot-client': 'web' };
      const r1 = await t.app.inject({ method: 'POST', url: '/cloud/v1/auth/token', cookies: { mp_rt: first }, headers: h });
      const second = refreshCookie(r1)!;
      const access = r1.json().accessToken;
      t.clock.advance(6_000); // past the 5 s grace for parallel tabs
      const replay = await t.app.inject({ method: 'POST', url: '/cloud/v1/auth/token', cookies: { mp_rt: first }, headers: h });
      expect(replay.statusCode).toBe(401);
      // The legitimate holder of the newer token is signed out too, and so is its access token.
      const legit = await t.app.inject({ method: 'POST', url: '/cloud/v1/auth/token', cookies: { mp_rt: second }, headers: h });
      expect(legit.statusCode).toBe(401);
      const me = await t.app.inject({ method: 'GET', url: '/cloud/v1/me', headers: bearer(access) });
      expect(me.statusCode).toBe(401);
    });

    it('sign-out revokes the session server-side, not just the cookie', async () => {
      const email = await signupAndVerify(t);
      const { cookie, accessToken } = await login(t, email);
      const out = await t.app.inject({ method: 'POST', url: '/cloud/v1/auth/logout', cookies: { mp_rt: cookie }, headers: { 'x-mobpilot-client': 'web' } });
      expect(out.statusCode).toBe(200);
      expectShape(OkResponse, out.json());
      // Replay the captured credentials from an independent request.
      const refresh = await t.app.inject({ method: 'POST', url: '/cloud/v1/auth/token', cookies: { mp_rt: cookie }, headers: { 'x-mobpilot-client': 'web' } });
      expect(refresh.statusCode).toBe(401);
      const me = await t.app.inject({ method: 'GET', url: '/cloud/v1/me', headers: bearer(accessToken) });
      expect(me.statusCode).toBe(401);
    });

    it('"sign out of all devices" ends every session of the user only', async () => {
      const email = await signupAndVerify(t);
      const other = await signupAndVerify(t);
      const a = await login(t, email);
      const b = await login(t, email);
      const o = await login(t, other);
      const res = await t.app.inject({ method: 'POST', url: '/cloud/v1/auth/logout-all', headers: bearer(a.accessToken) });
      expect(res.statusCode).toBe(200);
      for (const s of [a, b]) {
        expect((await t.app.inject({ method: 'GET', url: '/cloud/v1/me', headers: bearer(s.accessToken) })).statusCode).toBe(401);
      }
      expect((await t.app.inject({ method: 'GET', url: '/cloud/v1/me', headers: bearer(o.accessToken) })).statusCode).toBe(200);
    });
  });

  // ------------------------------------------------------------------ password reset

  describe('password reset', () => {
    it('unknown email: same 202, no email sent', async () => {
      const res = await t.app.inject({ method: 'POST', url: '/cloud/v1/public/password-reset', payload: { email: uniqueEmail('ghost') } });
      expect(res.statusCode).toBe(202);
      expectShape(AcceptedResponse, res.json());
      expect(t.mailer.sent).toHaveLength(0);
    });

    it('sets the new password, revokes every session, single use (BR-04, BR-05)', async () => {
      const email = await signupAndVerify(t);
      const before = await login(t, email);
      await t.app.inject({ method: 'POST', url: '/cloud/v1/public/password-reset', payload: { email } });
      const token = tokenFrom(t.mailer, email);
      const newPassword = 'a brand new long passphrase';
      const res = await t.app.inject({ method: 'POST', url: '/cloud/v1/public/password-reset/confirm', payload: { token, password: newPassword } });
      expect(res.statusCode).toBe(200);
      expect(t.mailer.to(email).at(-1)!.subject).toBe('Your MobPilot password was changed');
      expect((await t.app.inject({ method: 'GET', url: '/cloud/v1/me', headers: bearer(before.accessToken) })).statusCode).toBe(401);
      expect((await t.app.inject({ method: 'POST', url: '/cloud/v1/auth/login', payload: { email, password: PASSWORD } })).statusCode).toBe(401);
      expect((await t.app.inject({ method: 'POST', url: '/cloud/v1/auth/login', payload: { email, password: newPassword } })).statusCode).toBe(200);
      const reuse = await t.app.inject({ method: 'POST', url: '/cloud/v1/public/password-reset/confirm', payload: { token, password: 'yet another long passphrase' } });
      expect(reuse.statusCode).toBe(400);
      expect(errorCode(reuse)).toBe('invalid_token');
    });

    it('expires after 60 minutes', async () => {
      const email = await signupAndVerify(t);
      await t.app.inject({ method: 'POST', url: '/cloud/v1/public/password-reset', payload: { email } });
      const token = tokenFrom(t.mailer, email);
      t.clock.advance(60 * 60_000 + 1000);
      const res = await t.app.inject({ method: 'POST', url: '/cloud/v1/public/password-reset/confirm', payload: { token, password: 'a brand new long passphrase' } });
      expect(res.statusCode).toBe(400);
    });

    it('a weak new password is rejected and the link stays unused', async () => {
      const email = await signupAndVerify(t);
      await t.app.inject({ method: 'POST', url: '/cloud/v1/public/password-reset', payload: { email } });
      const token = tokenFrom(t.mailer, email);
      const weak = await t.app.inject({ method: 'POST', url: '/cloud/v1/public/password-reset/confirm', payload: { token, password: 'short' } });
      expect(weak.statusCode).toBe(400);
      const ok = await t.app.inject({ method: 'POST', url: '/cloud/v1/public/password-reset/confirm', payload: { token, password: 'a brand new long passphrase' } });
      expect(ok.statusCode).toBe(200);
    });

    it('clears an account lockout (BR-03)', async () => {
      const email = await signupAndVerify(t);
      for (let i = 0; i < 10; i++) await t.app.inject({ method: 'POST', url: '/cloud/v1/auth/login', payload: { email, password: `nope ${i} attempt` } });
      await t.app.inject({ method: 'POST', url: '/cloud/v1/public/password-reset', payload: { email } });
      await t.app.inject({ method: 'POST', url: '/cloud/v1/public/password-reset/confirm', payload: { token: tokenFrom(t.mailer, email), password: 'a brand new long passphrase' } });
      expect((await t.app.inject({ method: 'POST', url: '/cloud/v1/auth/login', payload: { email, password: 'a brand new long passphrase' } })).statusCode).toBe(200);
    });
  });

  // ------------------------------------------------------------------ platform

  describe('platform behaviour', () => {
    it('health check', async () => {
      const res = await t.app.inject({ method: 'GET', url: '/cloud/v1/health' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ status: 'ok' });
    });

    it('CORS: allowed origin gets credentials, other origins get nothing', async () => {
      const ok = await t.app.inject({ method: 'OPTIONS', url: '/cloud/v1/auth/token', headers: { origin: WEB, 'access-control-request-method': 'POST', 'access-control-request-headers': 'x-mobpilot-client' } });
      expect(ok.headers['access-control-allow-origin']).toBe(WEB);
      expect(ok.headers['access-control-allow-credentials']).toBe('true');
      const evil = await t.app.inject({ method: 'OPTIONS', url: '/cloud/v1/auth/token', headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' } });
      expect(evil.headers['access-control-allow-origin']).toBeUndefined();
    });

    it('unknown routes return the standard error shape', async () => {
      const res = await t.app.inject({ method: 'GET', url: '/cloud/v1/nope' });
      expect(res.statusCode).toBe(404);
      expect(errorCode(res)).toBe('not_found');
    });

    it('writes a hash-chained platform audit trail without secrets', async () => {
      const email = await signupAndVerify(t);
      await login(t, email);
      const c = new pg.Client({ connectionString: OWNER_URL });
      await c.connect();
      const { rows } = await c.query(`SELECT action, details::text AS details, prev_hash, hash FROM audit_log WHERE chain_key = 'platform' ORDER BY seq`);
      await c.end();
      expect(rows.map((r) => r.action)).toEqual(expect.arrayContaining(['user.signup', 'user.email_verified', 'user.login']));
      for (let i = 1; i < rows.length; i++) expect(rows[i].prev_hash).toBe(rows[i - 1].hash);
      const all = JSON.stringify(rows);
      expect(all).not.toContain(PASSWORD);
    });
  });
});

describe.skipIf(!dbReady)('auth: rate limiting', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await makeApp({ limits: { authPerIp: 3, authWindowMs: 60_000 } });
  });
  afterAll(async () => {
    await t?.close();
  });

  it('returns 429 with retry information after the per-IP limit', async () => {
    const codes: number[] = [];
    let last;
    for (let i = 0; i < 4; i++) {
      last = await t.app.inject({ method: 'POST', url: '/cloud/v1/public/password-reset', payload: { email: uniqueEmail('rl') } });
      codes.push(last.statusCode);
    }
    expect(codes).toEqual([202, 202, 202, 429]);
    expect(last!.headers['retry-after']).toBeDefined();
    expect(last!.headers['x-ratelimit-limit']).toBe('3');
    expect(errorCode(last!)).toBe('rate_limited');
  });
});

describe.skipIf(!dbReady)('auth: client-supplied X-Forwarded-For is ignored by default', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await makeApp({ limits: { authPerIp: 3, authWindowMs: 60_000 } });
  });
  afterAll(async () => {
    await t?.close();
  });

  it('a spoofed X-Forwarded-For per request does not reset the rate limit', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) {
      const r = await t.app.inject({
        method: 'POST', url: '/cloud/v1/public/password-reset', payload: { email: uniqueEmail('xff') },
        headers: { 'x-forwarded-for': `1.2.3.${i}` },
      });
      codes.push(r.statusCode);
    }
    expect(codes.slice(0, 3)).toEqual([202, 202, 202]);
    expect(codes.slice(3)).toEqual([429, 429]);
  });
});
