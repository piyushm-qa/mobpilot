import { decideAccess, type AccessState, type PermitClaims, type SignedOutReason } from '@mobpilot/shared';
import { trustedKeys, verifyPermit } from './permit';

/**
 * The app's sign-in with the MobPilot server (supabase/functions/api), from the Electron main process.
 *
 * - Tokens live here only: never in the window, the local API, the agents or the logs. The window
 *   gets the state (who is signed in, until when it works offline), never a token.
 * - One refresh runs at a time, and the new refresh token is saved before it is used: the old one
 *   is spent the moment the server answers.
 * - Only a clear answer from the server ends a session (401, or 403 with the account's state).
 *   No network, a timeout, 429 and 5xx leave everything as it was; the permit lets the app work
 *   without the server for 7 days.
 */

/** What is kept between launches, encrypted (see the store in index.ts). */
export interface SavedSession {
  v: 1;
  refreshToken: string;
  permit: string;
  /** This computer's clock when the permit arrived. */
  receivedAt: number;
  /** The latest time this computer's clock showed while signed in. */
  highWater: number;
  /** When the server last accepted a check. */
  lastOkAt?: number;
}

export interface SessionStore {
  load(): Promise<SavedSession | null>;
  save(s: SavedSession): Promise<void>;
  clear(): Promise<void>;
  /** False when the session is kept in memory only (Linux without a keyring): sign in again after a restart. */
  readonly persistent: boolean;
}

export interface DeviceInfo {
  /** The computer's name, shown to the admin. */
  name: string;
  platform: string;
  version: string;
  build?: string;
}

/** A form's answer: done, or the message to show and the field it belongs to. */
export type FormResult = { ok: true } | { ok: false; message: string; field?: 'email' | 'password' | 'current' | 'next' };

export interface CloudSessionOptions {
  /** The office server's address, e.g. http://192.168.1.20:8790. Read on every request: the person can change it. */
  server: () => string;
  /** Ed25519 public keys (base64 SPKI) the permit must be signed with. */
  publicKeys: string[];
  store: SessionStore;
  device: DeviceInfo;
  fetch?: typeof fetch;
  now?: () => number;
  /** Per request; sign-out waits at most 2 s. */
  timeoutMs?: number;
  onChange?: (state: AccessState) => void;
}

type Answer =
  | { kind: 'answer'; status: number; code?: string; message: string; data: Record<string, unknown> | null }
  | { kind: 'unreachable' };

/** 403 codes that end the session, and how the sign-in screen explains them. */
const ENDED_BY: Record<string, SignedOutReason> = {
  DESKTOP_ACCESS_REQUIRED: 'access_off',
  ACCOUNT_SUSPENDED: 'suspended',
  ACCOUNT_DELETED: 'deleted',
};

/** Server field names → the app's form fields. */
const FIELD: Record<string, 'email' | 'password' | 'current' | 'next'> = {
  email: 'email', password: 'next', new_password: 'next', current_password: 'current',
};

const VERSION = /^\d{1,9}(\.\d{1,9}){0,3}$/;
const BUILD = /^[A-Za-z0-9._-]{1,32}$/;
const PLATFORMS = new Set(['win32', 'linux', 'darwin']);
/** A clock this close to the server's is right, so a check may reset the high-water mark. */
const CLOCK_AGREES_MS = 10 * 60_000;
/** The high-water mark is saved when it moved this far, so a clock moved back while offline is noticed. */
const HIGH_WATER_STEP_MS = 5 * 60_000;

export class CloudSession {
  private readonly keys;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private saved: SavedSession | null = null;
  private claims: PermitClaims | null = null;
  private signedOutReason: SignedOutReason | undefined;
  private access: { token: string; expiresAt: number } | null = null;
  private refreshing: Promise<void> | null = null;
  private lastAttemptAt = 0;
  private savedHighWater = 0;
  private started = false;
  private last = '';

  constructor(private readonly opts: CloudSessionOptions) {
    this.keys = trustedKeys(opts.publicKeys);
    this.fetchImpl = opts.fetch ?? fetch;
    this.now = opts.now ?? Date.now;
  }

  /** True when no public key was built in: nobody can sign in, so packaging refuses such a build. */
  get unconfigured(): boolean {
    return this.keys.length === 0;
  }

  get persistent(): boolean {
    return this.opts.store.persistent;
  }

  state(): AccessState {
    if (!this.started) return { kind: 'starting' };
    const now = this.now();
    return decideAccess({ now, permit: this.claims, signedOutReason: this.signedOutReason, highWater: this.saved?.highWater, lastOkAt: this.saved?.lastOkAt });
  }

  /** Loads the saved session. The caller then runs check(). */
  async restore(): Promise<AccessState> {
    const s = await this.opts.store.load().catch(() => null);
    const claims = s ? verifyPermit(s.permit, this.keys, s.receivedAt) : null;
    if (s && claims) {
      this.saved = s;
      this.claims = claims;
      this.savedHighWater = s.highWater;
    } else if (s) {
      await this.opts.store.clear().catch(() => undefined);
    }
    this.started = true;
    return this.emit();
  }

  /** Every minute: the offline time may have run out, and the clock's high-water mark moves on. */
  async tick(): Promise<AccessState> {
    const now = this.now();
    if (this.saved && now > this.saved.highWater) {
      this.saved = { ...this.saved, highWater: now };
      if (now - this.savedHighWater >= HIGH_WATER_STEP_MS) await this.persist();
    }
    return this.emit();
  }

  /** Asks the server whether the session still stands (a refresh). One at a time. */
  check(): Promise<void> {
    if (!this.saved) return Promise.resolve();
    this.lastAttemptAt = this.now();
    this.refreshing ??= this.refresh().finally(() => { this.refreshing = null; });
    return this.refreshing;
  }

  /** On window focus: the light check, at most once a minute. */
  checkSoon(): Promise<void> {
    return this.now() - this.lastAttemptAt >= 60_000 ? this.ping() : Promise.resolve();
  }

  /**
   * Every minute: asks the server whether this session still stands, with the access token, so an
   * admin turning access off (or signing the person out) locks the app within a minute. It spends no
   * refresh token. A refusal leads to one refresh, whose answer says why; no network, 429 and 5xx
   * change nothing. When the access token is due, the refresh is the check.
   */
  async ping(): Promise<void> {
    const saved = this.saved;
    if (!saved || !this.claims || this.refreshing) return;
    // Choosing a password: the server refuses most requests until then, and the form is the check.
    if (this.claims.mustChangePassword) return;
    const now = this.now();
    if (!this.access || this.access.expiresAt - 90_000 <= now) return this.check();
    this.lastAttemptAt = now;
    const r = await this.request('GET', '/api/user/self', undefined, this.access.token);
    if (this.saved !== saved || r.kind === 'unreachable') return;
    if (r.status === 200) {
      this.saved = { ...saved, lastOkAt: this.now() };
      this.emit();
    } else if (r.status === 401 || (r.status === 403 && r.code && ENDED_BY[r.code])) {
      this.access = null;
      return this.check();
    }
  }

  async signIn(email: string, password: string): Promise<FormResult> {
    const d = this.opts.device;
    const r = await this.post('/api/auth/signin', {
      email, password, client: 'desktop',
      device_name: d.name.trim().slice(0, 100) || undefined,
      client_platform: PLATFORMS.has(d.platform) ? d.platform : undefined,
      client_version: VERSION.test(d.version) ? d.version : undefined,
      client_build: d.build && BUILD.test(d.build) ? d.build : undefined,
    });
    if (r.kind === 'unreachable') return { ok: false, message: this.unreachableMessage() };
    if (r.status !== 200) return formError(r, "The server couldn't sign you in right now. Try again in a minute.");
    const now = this.now();
    const data = r.data ?? {};
    const claims = verifyPermit(data['permit'], this.keys, now);
    if (!claims || typeof data['refresh_token'] !== 'string') return { ok: false, message: "The server's answer could not be verified, so MobPilot did not sign in. Check the server address with your admin." };
    this.saved = { v: 1, refreshToken: data['refresh_token'], permit: data['permit'] as string, receivedAt: now, highWater: now, lastOkAt: now };
    this.claims = claims;
    this.signedOutReason = undefined;
    this.keepAccessToken(data, now);
    await this.persist();
    this.emit();
    return { ok: true };
  }

  /** Emails a link to choose a new password. The answer is the same whether or not the account exists. */
  async forgotPassword(email: string): Promise<FormResult> {
    const r = await this.post('/api/auth/forgot-password', { email });
    if (r.kind === 'unreachable') return { ok: false, message: this.unreachableMessage() };
    if (r.status === 200 || r.status === 202) return { ok: true };
    return formError(r, "The server couldn't send the email right now. Try again in a minute.");
  }

  /** Changes the person's password (and ends a temporary one). Their other sessions end; this one stays. */
  async changePassword(current: string, next: string): Promise<FormResult> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.accessToken();
      if (!token) return { ok: false, message: this.saved ? this.unreachableMessage() : 'You were signed out. Sign in again to carry on.' };
      const r = await this.post('/api/auth/change-password', { current_password: current, new_password: next }, token);
      if (r.kind === 'unreachable') return { ok: false, message: this.unreachableMessage() };
      // The access token was refused (it ended early): one refresh, then once more.
      if (r.status === 401 && attempt === 0) { this.access = null; continue; }
      if (r.status === 401) { await this.end('session_ended'); return { ok: false, message: 'You were signed out. Sign in again to carry on.' }; }
      if (r.status !== 200) {
        if (r.code === 'INVALID_CURRENT_PASSWORD') return { ok: false, message: r.message, field: 'current' };
        return formError(r, "The server couldn't change your password right now. Try again in a minute.");
      }
      const now = this.now();
      const claims = this.claims && verifyPermit(r.data?.['permit'], this.keys, now, this.claims);
      if (!claims || !this.saved) { await this.end('not_verified'); return { ok: false, message: "The server's answer could not be verified. Sign in again." }; }
      this.saved = { ...this.saved, permit: r.data!['permit'] as string, receivedAt: now, lastOkAt: now };
      this.claims = claims;
      await this.persist();
      this.emit();
      return { ok: true };
    }
    return { ok: false, message: this.unreachableMessage() };
  }

  /** Ends the session here at once, then tells the server (waiting at most 2 s). */
  async signOut(): Promise<void> {
    const refreshToken = this.saved?.refreshToken;
    this.saved = null;
    this.claims = null;
    this.access = null;
    this.signedOutReason = undefined;
    await this.opts.store.clear().catch(() => undefined);
    this.emit();
    if (refreshToken) await this.post('/api/auth/logout', { refresh_token: refreshToken, client: 'desktop' }, undefined, 2000);
  }

  // ─── Inside ─────────────────────────────────────────────────────────────────

  private async refresh(): Promise<void> {
    const saved = this.saved;
    const claims = this.claims;
    if (!saved || !claims) return;
    const r = await this.post('/api/auth/refresh-token', { refresh_token: saved.refreshToken, client: 'desktop' });
    // Signed out while the check was on its way: its answer is not wanted, and the session it renewed ends too.
    if (this.saved !== saved) {
      const renewed = r.kind === 'answer' && r.status === 200 ? r.data?.['refresh_token'] : undefined;
      if (typeof renewed === 'string') await this.post('/api/auth/logout', { refresh_token: renewed, client: 'desktop' }, undefined, 2000);
      return;
    }
    if (r.kind === 'unreachable' || r.status === 429 || r.status >= 500) { this.emit(); return; }
    if (r.status === 401) return this.end('session_ended');
    if (r.status === 403 && r.code && ENDED_BY[r.code]) return this.end(ENDED_BY[r.code]!);
    if (r.status !== 200) { this.emit(); return; }
    const data = r.data ?? {};
    const now = this.now();
    const next = verifyPermit(data['permit'], this.keys, now, claims);
    if (!next || typeof data['refresh_token'] !== 'string') return this.end('not_verified');
    // A clock that agrees with the server's is right: a high-water mark left by a clock that ran ahead is reset.
    const highWater = Math.abs(now - next.issuedAt) <= CLOCK_AGREES_MS ? now : Math.max(saved.highWater, now);
    this.saved = { v: 1, refreshToken: data['refresh_token'], permit: data['permit'] as string, receivedAt: now, highWater, lastOkAt: now };
    this.claims = next;
    // Saved before the access token is used: the old refresh token is spent.
    await this.persist();
    this.keepAccessToken(data, now);
    this.emit();
  }

  private async accessToken(): Promise<string | null> {
    if (this.access && this.access.expiresAt - 30_000 > this.now()) return this.access.token;
    await this.check();
    return this.access?.token ?? null;
  }

  private keepAccessToken(data: Record<string, unknown>, now: number): void {
    const token = data['access_token'];
    const seconds = typeof data['expires_in'] === 'number' ? data['expires_in'] : 0;
    this.access = typeof token === 'string' && seconds > 0 ? { token, expiresAt: now + seconds * 1000 } : null;
  }

  private async end(reason: SignedOutReason): Promise<void> {
    this.saved = null;
    this.claims = null;
    this.access = null;
    this.signedOutReason = reason;
    await this.opts.store.clear().catch(() => undefined);
    this.emit();
  }

  private async persist(): Promise<void> {
    if (!this.saved) return;
    try {
      await this.opts.store.save(this.saved);
      this.savedHighWater = this.saved.highWater;
    } catch (e) {
      // Kept in memory: the person signs in again after a restart.
      console.warn(`[mobpilot] the sign-in could not be saved: ${(e as Error).message}`);
    }
  }

  private emit(): AccessState {
    const s = this.state();
    const key = JSON.stringify(s);
    if (key !== this.last) {
      this.last = key;
      this.opts.onChange?.(s);
    }
    return s;
  }

  private unreachableMessage(): string {
    return `Can't reach the MobPilot server at ${this.opts.server()}. Check that this computer is on the office network, or change the server address.`;
  }

  private post(path: string, body: unknown, bearer?: string, timeoutMs?: number): Promise<Answer> {
    return this.request('POST', path, body, bearer, timeoutMs);
  }

  private async request(method: 'GET' | 'POST', path: string, body: unknown, bearer?: string, timeoutMs = this.opts.timeoutMs ?? 15_000): Promise<Answer> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.opts.server().replace(/\/+$/, '')}${path}`, {
        method,
        headers: {
          ...(method === 'POST' ? { 'content-type': 'application/json' } : {}),
          ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
        },
        ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      return { kind: 'unreachable' };
    }
    type Envelope = { meta?: { message?: unknown; code?: unknown }; data?: unknown } | null;
    let json: Envelope;
    try {
      json = (await res.json()) as Envelope;
    } catch {
      // Not the MobPilot server (a proxy page, a router): as good as unreachable.
      return { kind: 'unreachable' };
    }
    const meta = json?.meta ?? {};
    const data = json?.data && typeof json.data === 'object' ? (json.data as Record<string, unknown>) : null;
    return {
      kind: 'answer', status: res.status, data,
      code: typeof meta.code === 'string' ? meta.code : undefined,
      message: typeof meta.message === 'string' ? meta.message.slice(0, 400) : '',
    };
  }
}

/** A refused form: the field the server named, else its message, else `fallback`. */
function formError(r: Extract<Answer, { kind: 'answer' }>, fallback: string): FormResult {
  const errors = Array.isArray(r.data?.['errors']) ? (r.data!['errors'] as { field?: unknown; message?: unknown }[]) : [];
  const first = errors.find((e) => typeof e.field === 'string' && FIELD[e.field] && typeof e.message === 'string');
  if (first) return { ok: false, message: String(first.message).slice(0, 400), field: FIELD[first.field as string] };
  if (r.status === 429) return { ok: false, message: r.message || 'Too many attempts. Wait a few minutes, then try again.' };
  return { ok: false, message: r.status < 500 && r.message ? r.message : fallback };
}
