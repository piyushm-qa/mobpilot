import { describe, expect, it, vi } from 'vitest';
import type { AccessState } from '@mobpilot/shared';
import { CloudSession, type SavedSession, type SessionStore } from './cloud-session';
import { permitKey, signPermit } from './permit-fixtures';

const DAY = 86_400_000;
const T0 = Date.parse('2026-12-16T09:00:00Z');
const SERVER = 'http://192.168.1.20:8790';

type Reply = { status: number; code?: string; message?: string; data?: unknown };
type Handler = (body: Record<string, unknown>, auth: string | undefined) => Reply | 'hang' | 'offline';

/**
 * A fake office server. It signs permits with the office key (or another key, as a fake server would),
 * rotates refresh tokens and counts calls. `route` overrides the answer for one path.
 */
function fakeOffice(clock: { now: number }, opts: { key?: ReturnType<typeof permitKey>; mustChange?: boolean } = {}) {
  const key = opts.key ?? office;
  let serial = 0;
  let mustChange = opts.mustChange ?? false;
  let refreshToken = '';
  let accessToken = '';
  const calls: { path: string; body: Record<string, unknown>; auth?: string }[] = [];
  const routes = new Map<string, Handler>();
  const permit = () => signPermit(key, { iat: clock.now, offline_until: clock.now + 7 * DAY, must_change_password: mustChange });
  const pair = () => {
    serial++;
    refreshToken = `refresh-token-number-${serial}-of-the-office`;
    accessToken = `access-${serial}`;
    return { access_token: accessToken, token_type: 'Bearer', expires_in: 900, refresh_token: refreshToken, permit: permit() };
  };
  const defaults: Record<string, Handler> = {
    '/api/auth/signin': (b) => (b['password'] === 'correct horse battery staple'
      ? { status: 200, data: { ...pair(), user: { email: b['email'] } } }
      : { status: 401, code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect.' }),
    '/api/auth/refresh-token': (b) => (b['refresh_token'] === refreshToken
      ? { status: 200, data: { ...pair(), must_change_password: mustChange } }
      : { status: 401, code: 'UNAUTHENTICATED', message: 'Your session has ended. Sign in again.' }),
    '/api/auth/change-password': (b, auth) => {
      if (auth !== `Bearer ${accessToken}`) return { status: 401, code: 'UNAUTHENTICATED', message: 'Sign in to continue.' };
      if (b['current_password'] !== 'correct horse battery staple') return { status: 400, code: 'INVALID_CURRENT_PASSWORD', message: 'Your current password is incorrect.' };
      if (String(b['new_password']).length < 8) return { status: 400, code: 'VALIDATION_FAILED', message: 'Check the highlighted fields.', data: { errors: [{ field: 'password', message: 'Use at least 8 characters' }] } };
      mustChange = false;
      return { status: 200, data: { user: {}, permit: permit() } };
    },
    '/api/auth/logout': () => ({ status: 200, data: { ok: true } }),
    '/api/user/self': (_b, auth) => (auth === `Bearer ${accessToken}`
      ? { status: 200, data: { email: 'asha.rao@example.test' } }
      : { status: 401, code: 'UNAUTHENTICATED', message: 'Sign in to continue.' }),
  };
  const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    expect(u.origin).toBe(SERVER);
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    expect(init?.method ?? 'GET').toBe(u.pathname === '/api/user/self' ? 'GET' : 'POST');
    const auth = (init?.headers as Record<string, string> | undefined)?.['authorization'];
    calls.push({ path: u.pathname, body, auth });
    const answer = (routes.get(u.pathname) ?? defaults[u.pathname]!)(body, auth);
    if (answer === 'offline') throw new TypeError('fetch failed');
    if (answer === 'hang') {
      return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('timed out', 'TimeoutError'))));
    }
    return new Response(JSON.stringify({ meta: { success: answer.status < 400, status: answer.status, message: answer.message ?? '', ...(answer.code ? { code: answer.code } : {}) }, data: answer.data ?? null }), { status: answer.status });
  });
  return { fetchImpl, calls, routes, get refreshToken() { return refreshToken; }, setMustChange: (v: boolean) => { mustChange = v; } };
}

function memoryStore(initial: SavedSession | null = null): SessionStore & { value: SavedSession | null; saves: SavedSession[] } {
  const store = {
    value: initial,
    saves: [] as SavedSession[],
    persistent: true,
    load: async () => store.value,
    save: async (s: SavedSession) => { store.value = s; store.saves.push(s); },
    clear: async () => { store.value = null; },
  };
  return store;
}

const office = permitKey();

function setup(opts: { store?: ReturnType<typeof memoryStore>; key?: ReturnType<typeof permitKey>; mustChange?: boolean } = {}) {
  const clock = { now: T0 };
  const server = fakeOffice(clock, opts);
  const store = opts.store ?? memoryStore();
  const states: AccessState[] = [];
  const session = new CloudSession({
    server: () => SERVER, publicKeys: [office.spki], store, fetch: server.fetchImpl as unknown as typeof fetch, now: () => clock.now,
    device: { name: 'QA-PC-07', platform: 'win32', version: '4.1.0' }, onChange: (s) => states.push(s), timeoutMs: 200,
  });
  return { clock, server, store, session, states };
}

const PASSWORD = 'correct horse battery staple';

describe('CloudSession: signing in', () => {
  it('signs in, saves the session, and tells the server which computer and version it is', async () => {
    const { session, store, server } = setup();
    await session.restore();
    expect(session.state()).toEqual({ kind: 'signed_out' });
    expect(await session.signIn('asha.rao@example.test', PASSWORD)).toEqual({ ok: true });
    expect(session.state()).toMatchObject({ kind: 'signed_in', online: true, account: { email: 'asha.rao@example.test', name: 'Asha Rao' } });
    expect(store.value?.refreshToken).toBe(server.refreshToken);
    expect(server.calls[0]!.body).toMatchObject({ client: 'desktop', device_name: 'QA-PC-07', client_platform: 'win32', client_version: '4.1.0' });
  });

  it('never puts a token in the state the window sees', async () => {
    const { session, states } = setup();
    await session.restore();
    await session.signIn('asha.rao@example.test', PASSWORD);
    expect(JSON.stringify(states)).not.toMatch(/token|refresh-token-number|access-\d/);
  });

  it("shows the server's message for a wrong password and stays signed out", async () => {
    const { session, store } = setup();
    await session.restore();
    expect(await session.signIn('asha.rao@example.test', 'wrong')).toEqual({ ok: false, message: 'Email or password is incorrect.' });
    expect(session.state().kind).toBe('signed_out');
    expect(store.value).toBeNull();
  });

  it('names the server address when it cannot be reached', async () => {
    const { session, server } = setup();
    await session.restore();
    server.routes.set('/api/auth/signin', () => 'offline');
    const r = await session.signIn('asha.rao@example.test', PASSWORD);
    expect(r).toMatchObject({ ok: false, message: expect.stringContaining(SERVER) });
  });

  it('refuses a server whose permit is not signed with the built-in key (a fake server)', async () => {
    const { session, store } = setup({ key: permitKey() });
    await session.restore();
    const r = await session.signIn('asha.rao@example.test', PASSWORD);
    expect(r).toMatchObject({ ok: false, message: expect.stringContaining('could not be verified') });
    expect(session.state().kind).toBe('signed_out');
    expect(store.value).toBeNull();
  });
});

describe('CloudSession: forgot password', () => {
  it('asks the server to email a link, and names the address when it cannot be reached', async () => {
    const { session, server } = setup();
    await session.restore();
    server.routes.set('/api/auth/forgot-password', () => ({ status: 202, data: { status: 'accepted' } }));
    expect(await session.forgotPassword('asha.rao@example.test')).toEqual({ ok: true });
    expect(server.calls.at(-1)).toMatchObject({ path: '/api/auth/forgot-password', body: { email: 'asha.rao@example.test' } });
    server.routes.set('/api/auth/forgot-password', () => ({ status: 400, code: 'VALIDATION_FAILED', message: 'Enter a valid email', data: { errors: [{ field: 'email', message: 'Enter a valid email' }] } }));
    expect(await session.forgotPassword('nope')).toEqual({ ok: false, message: 'Enter a valid email', field: 'email' });
    server.routes.set('/api/auth/forgot-password', () => 'offline');
    expect(await session.forgotPassword('asha.rao@example.test')).toMatchObject({ ok: false, message: expect.stringContaining(SERVER) });
    expect(session.state().kind).toBe('signed_out');
  });
});

describe('CloudSession: the temporary password', () => {
  it('asks for a new password first, then opens', async () => {
    const { session, server } = setup({ mustChange: true });
    await session.restore();
    await session.signIn('asha.rao@example.test', PASSWORD);
    expect(session.state().kind).toBe('choose_password');
    expect(await session.changePassword('wrong', 'a new long password')).toEqual({ ok: false, message: 'Your current password is incorrect.', field: 'current' });
    expect(await session.changePassword(PASSWORD, 'short')).toEqual({ ok: false, message: 'Use at least 8 characters', field: 'next' });
    expect(await session.changePassword(PASSWORD, 'a new long password')).toEqual({ ok: true });
    expect(session.state().kind).toBe('signed_in');
    expect(server.calls.filter((c) => c.path === '/api/auth/change-password').every((c) => c.auth === 'Bearer access-1')).toBe(true);
  });

  it('refreshes once when the access token has run out, then changes the password', async () => {
    const { session, server, clock } = setup({ mustChange: true });
    await session.restore();
    await session.signIn('asha.rao@example.test', PASSWORD);
    clock.now += 20 * 60_000;
    expect(await session.changePassword(PASSWORD, 'a new long password')).toEqual({ ok: true });
    expect(server.calls.map((c) => c.path)).toEqual(['/api/auth/signin', '/api/auth/refresh-token', '/api/auth/change-password']);
  });
});

describe('CloudSession: checks with the server', () => {
  async function signedIn(over: Parameters<typeof setup>[0] = {}) {
    const t = setup(over);
    await t.session.restore();
    await t.session.signIn('asha.rao@example.test', PASSWORD);
    return t;
  }

  it('runs one refresh for checks asked at the same time, and saves the new refresh token', async () => {
    const { session, server, store } = await signedIn();
    await Promise.all([session.check(), session.check(), session.checkSoon()]);
    expect(server.calls.filter((c) => c.path === '/api/auth/refresh-token')).toHaveLength(1);
    expect(store.value?.refreshToken).toBe(server.refreshToken);
    expect(server.refreshToken).toBe('refresh-token-number-2-of-the-office');
  });

  it('checks at most once a minute on window focus, with the light check', async () => {
    const { session, server, clock } = await signedIn();
    await session.check();
    await session.checkSoon();
    clock.now += 61_000;
    await session.checkSoon();
    // Only the explicit check spends a refresh token; focus uses the light check.
    expect(server.calls.filter((c) => c.path === '/api/auth/refresh-token')).toHaveLength(1);
    expect(server.calls.filter((c) => c.path === '/api/user/self')).toHaveLength(1);
  });

  it('never locks on no network, a timeout, 429 or 5xx', async () => {
    const { session, server, clock } = await signedIn();
    for (const answer of ['offline', 'hang', { status: 429, code: 'RATE_LIMITED' }, { status: 500 }, { status: 503 }] as const) {
      server.routes.set('/api/auth/refresh-token', () => answer);
      clock.now += 61_000;
      await session.check();
      expect(session.state().kind).toBe('signed_in');
    }
    clock.now += 30 * 60_000;
    expect(session.state()).toMatchObject({ kind: 'signed_in', online: false });
  });

  it('signs out when the server says the session ended, and forgets it', async () => {
    const { session, server, store } = await signedIn();
    server.routes.set('/api/auth/refresh-token', () => ({ status: 401, code: 'UNAUTHENTICATED' }));
    await session.check();
    expect(session.state()).toEqual({ kind: 'signed_out', reason: 'session_ended' });
    expect(store.value).toBeNull();
  });

  it('says why when the admin turned access off, suspended or deleted the account', async () => {
    for (const [code, reason] of [['DESKTOP_ACCESS_REQUIRED', 'access_off'], ['ACCOUNT_SUSPENDED', 'suspended'], ['ACCOUNT_DELETED', 'deleted']] as const) {
      const { session, server } = await signedIn();
      server.routes.set('/api/auth/refresh-token', () => ({ status: 403, code }));
      await session.check();
      expect(session.state()).toEqual({ kind: 'signed_out', reason });
    }
  });

  it('works without the server for 7 days, then locks until a check gets through', async () => {
    const { session, server, clock } = await signedIn();
    server.routes.set('/api/auth/refresh-token', () => 'offline');
    for (let day = 1; day < 7; day++) {
      clock.now = T0 + day * DAY;
      await session.tick();
      await session.check();
    }
    expect(session.state()).toMatchObject({ kind: 'signed_in', online: false });
    clock.now = T0 + 7 * DAY;
    expect((await session.tick()).kind).toBe('locked');
    server.routes.delete('/api/auth/refresh-token');
    await session.check();
    expect(session.state()).toMatchObject({ kind: 'signed_in', online: true });
  });

  it('locks when the clock is moved back, and the saved mark survives a restart', async () => {
    const { session, clock, store } = await signedIn();
    clock.now = T0 + 5 * DAY;
    await session.tick();
    expect(store.value?.highWater).toBe(T0 + 5 * DAY);
    clock.now = T0 + DAY;
    expect(await session.tick()).toMatchObject({ kind: 'locked', reason: 'clock' });

    const again = setup({ store });
    again.clock.now = T0 + DAY;
    expect(await again.session.restore()).toMatchObject({ kind: 'locked', reason: 'clock' });
  });

  it('resets a mark left by a clock that ran ahead, once a check shows the clock agrees with the server', async () => {
    const { session, clock, store } = await signedIn();
    clock.now = T0 + 30 * DAY; // the clock ran a month ahead
    await session.tick();
    clock.now = T0 + 60_000; // corrected
    expect(session.state()).toMatchObject({ kind: 'locked', reason: 'clock' });
    await session.check();
    expect(session.state().kind).toBe('signed_in');
    expect(store.value?.highWater).toBe(T0 + 60_000);
  });
});

describe('CloudSession: the check every minute', () => {
  async function signedIn(over: Parameters<typeof setup>[0] = {}) {
    const t = setup(over);
    await t.session.restore();
    await t.session.signIn('asha.rao@example.test', PASSWORD);
    t.server.calls.length = 0;
    return t;
  }
  const paths = (calls: { path: string }[]) => calls.map((c) => c.path);

  it('asks with the access token and spends no refresh token', async () => {
    const { session, server, store, clock } = await signedIn();
    const saved = store.value;
    clock.now += 60_000;
    await session.ping();
    expect(server.calls).toEqual([{ path: '/api/user/self', body: {}, auth: 'Bearer access-1' }]);
    expect(store.value).toBe(saved);
    expect(session.state()).toMatchObject({ kind: 'signed_in', online: true });
  });

  it('signs out and forgets the session at the next check when the admin turns access off, suspends or deletes the account', async () => {
    for (const [code, reason] of [['DESKTOP_ACCESS_REQUIRED', 'access_off'], ['ACCOUNT_SUSPENDED', 'suspended'], ['ACCOUNT_DELETED', 'deleted']] as const) {
      const { session, server, store } = await signedIn();
      server.routes.set('/api/user/self', () => ({ status: 403, code }));
      server.routes.set('/api/auth/refresh-token', () => ({ status: 403, code }));
      await session.ping();
      expect(session.state()).toEqual({ kind: 'signed_out', reason });
      expect(paths(server.calls)).toEqual(['/api/user/self', '/api/auth/refresh-token']);
      expect(store.value).toBeNull();
    }
  });

  it('signs out when the admin signed the person out everywhere', async () => {
    const { session, server } = await signedIn();
    server.routes.set('/api/user/self', () => ({ status: 401, code: 'UNAUTHENTICATED' }));
    server.routes.set('/api/auth/refresh-token', () => ({ status: 401, code: 'UNAUTHENTICATED' }));
    await session.ping();
    expect(session.state()).toEqual({ kind: 'signed_out', reason: 'session_ended' });
  });

  it('keeps the session when only the access token was refused: the refresh decides', async () => {
    const { session, server } = await signedIn();
    server.routes.set('/api/user/self', () => ({ status: 401, code: 'UNAUTHENTICATED' }));
    await session.ping();
    expect(paths(server.calls)).toEqual(['/api/user/self', '/api/auth/refresh-token']);
    expect(session.state()).toMatchObject({ kind: 'signed_in', online: true });
  });

  it('refreshes instead when the access token is due', async () => {
    const { session, server, clock } = await signedIn();
    clock.now += 14 * 60_000;
    await session.ping();
    expect(paths(server.calls)).toEqual(['/api/auth/refresh-token']);
    server.calls.length = 0;
    await session.ping();
    expect(server.calls).toEqual([{ path: '/api/user/self', body: {}, auth: 'Bearer access-2' }]);
  });

  it('never locks on no network, a timeout, 429, 5xx or another 403', async () => {
    const { session, server, store, clock } = await signedIn();
    const saved = store.value;
    for (const answer of ['offline', 'hang', { status: 429, code: 'RATE_LIMITED' }, { status: 500 }, { status: 503 }, { status: 403, code: 'FORBIDDEN' }] as const) {
      server.routes.set('/api/user/self', () => answer);
      clock.now += 60_000;
      await session.ping();
      expect(session.state().kind).toBe('signed_in');
    }
    expect(paths(server.calls).every((p) => p === '/api/user/self')).toBe(true);
    expect(store.value).toBe(saved);
  });

  it('shows offline 3 minutes after the last answer', async () => {
    const { session, server, clock } = await signedIn();
    server.routes.set('/api/user/self', () => 'offline');
    clock.now += 2 * 60_000;
    await session.ping();
    expect(session.state()).toMatchObject({ kind: 'signed_in', online: true });
    clock.now += 2 * 60_000;
    await session.ping();
    expect(session.state()).toMatchObject({ kind: 'signed_in', online: false });
    server.routes.delete('/api/user/self');
    await session.ping();
    expect(session.state()).toMatchObject({ kind: 'signed_in', online: true });
  });

  it('asks nothing while a new password is due, or when nobody is signed in', async () => {
    const { session, server } = await signedIn({ mustChange: true });
    await session.ping();
    const out = setup();
    await out.session.restore();
    await out.session.ping();
    expect(server.calls).toEqual([]);
    expect(out.server.calls).toEqual([]);
  });
});

describe('CloudSession: restarts and signing out', () => {
  it('opens offline after a restart from the saved session, then online after a check', async () => {
    const first = setup();
    await first.session.restore();
    await first.session.signIn('asha.rao@example.test', PASSWORD);
    const again = setup({ store: first.store });
    // The new launch shares the first one's fake server, so its tokens match.
    const shared = new CloudSession({
      server: () => SERVER, publicKeys: [office.spki], store: first.store, fetch: first.server.fetchImpl as unknown as typeof fetch,
      now: () => again.clock.now + 2 * 3_600_000, device: { name: 'QA-PC-07', platform: 'win32', version: '4.1.0' },
    });
    expect(await shared.restore()).toMatchObject({ kind: 'signed_in', online: false });
    await shared.check();
    expect(shared.state()).toMatchObject({ kind: 'signed_in', online: true });
  });

  it('forgets a saved session whose permit was changed on disk', async () => {
    const first = setup();
    await first.session.restore();
    await first.session.signIn('asha.rao@example.test', PASSWORD);
    const [body, sig] = first.store.value!.permit.split('.') as [string, string];
    const tampered = Buffer.from(Buffer.from(body, 'base64url').toString('utf8').replace('"must_change_password":false', '"must_change_password":true')).toString('base64url');
    const store = memoryStore({ ...first.store.value!, permit: `${tampered}.${sig}` });
    const again = setup({ store });
    expect(await again.session.restore()).toEqual({ kind: 'signed_out' });
    expect(store.value).toBeNull();
  });

  it('signs out here at once, tells the server, and waits at most 2 s for it', async () => {
    const { session, server, store } = setup();
    await session.restore();
    await session.signIn('asha.rao@example.test', PASSWORD);
    const token = server.refreshToken;
    server.routes.set('/api/auth/logout', () => 'hang');
    const started = Date.now();
    const done = session.signOut();
    expect(session.state()).toEqual({ kind: 'signed_out' });
    expect(store.value).toBeNull();
    await done;
    expect(Date.now() - started).toBeLessThan(3000);
    expect(server.calls.at(-1)).toMatchObject({ path: '/api/auth/logout', body: { refresh_token: token, client: 'desktop' } });
  });

  it('ends the renewed session too when signing out while a check is on its way', async () => {
    const { session, server } = setup();
    await session.restore();
    await session.signIn('asha.rao@example.test', PASSWORD);
    const checking = session.check();
    await session.signOut();
    await checking;
    const logouts = server.calls.filter((c) => c.path === '/api/auth/logout').map((c) => c.body['refresh_token']);
    expect(logouts).toContain(server.refreshToken);
    expect(session.state()).toEqual({ kind: 'signed_out' });
  });
});
