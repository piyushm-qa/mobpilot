import type { Config } from '../../config.js';
import { withTx, type Db, type Tx } from '../../db/pool.js';
import { writeAudit } from '../../lib/audit.js';
import { randomToken, sha256 } from '../../lib/crypto.js';
import { ApiError } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { Templates, type MailMessage, type Mailer } from '../../lib/mailer.js';
import type { AccessTokens } from '../../lib/tokens.js';
import type { UserDto } from '../../contracts.js';
import type { IdentityProvider } from './identity.js';
import { checkPassword } from './password-policy.js';

export interface RequestMeta {
  ip?: string;
  userAgent?: string;
}

interface UserRow {
  id: string;
  email: string;
  name: string;
  time_zone: string;
  email_verified_at: Date | null;
  status: 'active' | 'locked' | 'deleted';
  last_org_id: string | null;
  created_at: Date;
}

export function toUserDto(u: UserRow): UserDto {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    timeZone: u.time_zone,
    emailVerified: u.email_verified_at !== null,
    lastOrgId: u.last_org_id,
    createdAt: u.created_at.toISOString(),
  };
}

const USER_COLS = 'id, email, name, time_zone, email_verified_at, status, last_org_id, created_at';

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export interface IssuedSession {
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
  user: UserDto;
}

export class AuthService {
  constructor(
    private readonly db: Db,
    private readonly cfg: Config,
    private readonly identity: IdentityProvider,
    private readonly mailer: Mailer,
    private readonly tokens: AccessTokens,
    private readonly now: () => Date = () => new Date(),
    private readonly onMailError: (err: unknown) => void = () => {},
  ) {}

  /**
   * Sends after the request work is done and does not wait for the mail server, so every public route
   * answers in the same time whether or not an email goes out (review finding 6).
   */
  private deliver(mail: MailMessage | null): void {
    if (!mail) return;
    this.mailer.send(mail).catch((err) => this.onMailError(err));
  }

  // ------------------------------------------------------------------ sign-up

  /**
   * Always resolves the same way, whether or not the email is already registered (no account enumeration).
   * A new email gets a verification link; an existing verified one gets an "account exists" email;
   * an existing unverified one gets a fresh verification link (subject to the resend cooldown).
   */
  async signup(input: { name: string; email: string; password: string }, meta: RequestMeta): Promise<void> {
    const issues = checkPassword(input.password, input.email);
    if (issues.length) throw new ApiError(400, 'validation_error', 'Check the highlighted fields.', { issues });

    const emailNorm = normalizeEmail(input.email);
    const mail = await withTx(this.db, {}, async (tx) => {
      const existing = await tx.query<UserRow>(`SELECT ${USER_COLS} FROM users WHERE email_normalized = $1`, [emailNorm]);
      const user = existing.rows[0];
      if (user) {
        // Same hashing cost as a new sign-up, so response time does not reveal the account (finding 4).
        await this.identity.dummyWork(input.password);
        if (user.status === 'deleted') return null;
        if (user.email_verified_at) {
          // One "account exists" notice per cooldown, so repeated sign-ups cannot flood the inbox (finding 5).
          const n = await tx.query<{ signup_notice_at: Date | null }>('SELECT signup_notice_at FROM users WHERE id = $1 FOR UPDATE', [user.id]);
          const last = n.rows[0]?.signup_notice_at;
          if (last && this.now().getTime() - last.getTime() < this.cfg.auth.signupNoticeCooldownMin * 60_000) return null;
          await tx.query('UPDATE users SET signup_notice_at = $2 WHERE id = $1', [user.id, this.now()]);
          const signIn = `${this.cfg.publicWebUrl}/signin.html`;
          const reset = `${this.cfg.publicWebUrl}/forgot-password.html`;
          await writeAudit(tx, { scope: 'platform', actorType: 'anonymous', action: 'user.signup_existing', targetType: 'user', targetId: user.id, ip: meta.ip });
          return { to: user.email, ...Templates.accountExists(user.name, signIn, reset) };
        }
        // Unverified account: someone may have registered this email before its owner (finding 1).
        // Never verify the earlier password. Send a link that sets a new password, which also verifies
        // the email and ends every existing session.
        const recent = await tx.query<{ created_at: Date }>(
          `SELECT created_at FROM email_tokens WHERE user_id = $1 AND purpose = 'password_reset' ORDER BY created_at DESC LIMIT 1`, [user.id]);
        const lastSent = recent.rows[0]?.created_at;
        if (lastSent && this.now().getTime() - lastSent.getTime() < this.cfg.auth.resendCooldownSec * 1000) return null;
        const token = await this.createEmailToken(tx, user.id, 'password_reset', this.cfg.auth.resetTokenTtlMin);
        await writeAudit(tx, { scope: 'platform', actorType: 'anonymous', action: 'user.signup_unverified_existing', targetType: 'user', targetId: user.id, ip: meta.ip });
        return { to: user.email, ...Templates.finishSignup(input.name.trim(), `${this.cfg.publicWebUrl}/reset-password.html#token=${token}`) };
      }
      const id = newId('usr');
      const now = this.now();
      const inserted = await tx.query<UserRow>(
        `INSERT INTO users (id, email, email_normalized, name, terms_version, terms_accepted_at, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $6, $6) RETURNING ${USER_COLS}`,
        [id, input.email.trim(), emailNorm, input.name.trim(), this.cfg.auth.termsVersion, now]);
      await this.identity.setPassword(tx, id, input.password);
      await writeAudit(tx, { scope: 'platform', actorUserId: id, actorType: 'user', action: 'user.signup', targetType: 'user', targetId: id, ip: meta.ip });
      return this.prepareVerification(tx, inserted.rows[0]!);
    });
    this.deliver(mail);
  }

  /** Creates a new verification token (invalidating older ones) unless one was sent within the cooldown. */
  private async prepareVerification(tx: Tx, user: UserRow) {
    const recent = await tx.query<{ created_at: Date }>(
      `SELECT created_at FROM email_tokens WHERE user_id = $1 AND purpose = 'verify_email' ORDER BY created_at DESC LIMIT 1`, [user.id]);
    const last = recent.rows[0]?.created_at;
    if (last && this.now().getTime() - last.getTime() < this.cfg.auth.resendCooldownSec * 1000) return null;
    const token = await this.createEmailToken(tx, user.id, 'verify_email', this.cfg.auth.verifyTokenTtlHours * 60);
    // Token goes in the URL fragment: fragments are never sent to servers or leaked in Referer headers.
    return { to: user.email, ...Templates.verifyEmail(user.name, `${this.cfg.publicWebUrl}/verify-email.html#token=${token}`) };
  }

  private async createEmailToken(tx: Tx, userId: string, purpose: 'verify_email' | 'password_reset', ttlMin: number): Promise<string> {
    // BR-04: a new link invalidates older unused ones of the same purpose.
    await tx.query(`UPDATE email_tokens SET used_at = now() WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL`, [userId, purpose]);
    const token = randomToken();
    const now = this.now();
    await tx.query(
      `INSERT INTO email_tokens (id, user_id, purpose, token_hash, expires_at, created_at) VALUES ($1, $2, $3, $4, $5, $6)`,
      [newId('etk'), userId, purpose, sha256(token), new Date(now.getTime() + ttlMin * 60_000), now]);
    return token;
  }

  /** Marks a token used and returns its user, or throws one generic error for unknown, used or expired tokens. */
  private async consumeEmailToken(tx: Tx, token: string, purpose: 'verify_email' | 'password_reset'): Promise<UserRow> {
    const { rows } = await tx.query<{ id: string; user_id: string; expires_at: Date; used_at: Date | null }>(
      `SELECT id, user_id, expires_at, used_at FROM email_tokens WHERE token_hash = $1 AND purpose = $2 FOR UPDATE`,
      [sha256(token), purpose]);
    const row = rows[0];
    if (!row || row.used_at || row.expires_at <= this.now()) {
      throw new ApiError(400, 'invalid_token', 'This link is invalid or has expired. Request a new one.');
    }
    await tx.query('UPDATE email_tokens SET used_at = $2 WHERE id = $1', [row.id, this.now()]);
    const user = await tx.query<UserRow>(`SELECT ${USER_COLS} FROM users WHERE id = $1`, [row.user_id]);
    if (!user.rows[0] || user.rows[0].status === 'deleted') {
      throw new ApiError(400, 'invalid_token', 'This link is invalid or has expired. Request a new one.');
    }
    return user.rows[0];
  }

  async verifyEmail(token: string, meta: RequestMeta): Promise<void> {
    await withTx(this.db, {}, async (tx) => {
      const user = await this.consumeEmailToken(tx, token, 'verify_email');
      if (!user.email_verified_at) {
        await tx.query('UPDATE users SET email_verified_at = $2, updated_at = $2 WHERE id = $1', [user.id, this.now()]);
        // Sessions opened before the inbox owner proved control are not trusted (finding 1).
        await tx.query(`UPDATE sessions SET revoked_at = $2, revoked_reason = 'email_verified' WHERE user_id = $1 AND revoked_at IS NULL`, [user.id, this.now()]);
        await writeAudit(tx, { scope: 'platform', actorUserId: user.id, actorType: 'user', action: 'user.email_verified', targetType: 'user', targetId: user.id, ip: meta.ip });
      }
    });
  }

  /** Same response whether or not the email exists. */
  async resendVerification(email: string): Promise<void> {
    const mail = await withTx(this.db, {}, async (tx) => {
      const { rows } = await tx.query<UserRow>(`SELECT ${USER_COLS} FROM users WHERE email_normalized = $1`, [normalizeEmail(email)]);
      const user = rows[0];
      if (!user || user.email_verified_at || user.status !== 'active') return null;
      return this.prepareVerification(tx, user);
    });
    this.deliver(mail);
  }

  // ------------------------------------------------------------------ password reset

  /** Same response whether or not the email exists (BR: no enumeration). */
  async requestPasswordReset(email: string, meta: RequestMeta): Promise<void> {
    const mail = await withTx(this.db, {}, async (tx) => {
      const { rows } = await tx.query<UserRow>(`SELECT ${USER_COLS} FROM users WHERE email_normalized = $1`, [normalizeEmail(email)]);
      const user = rows[0];
      if (!user || user.status === 'deleted') return null;
      const recent = await tx.query<{ created_at: Date }>(
        `SELECT created_at FROM email_tokens WHERE user_id = $1 AND purpose = 'password_reset' ORDER BY created_at DESC LIMIT 1`, [user.id]);
      const last = recent.rows[0]?.created_at;
      if (last && this.now().getTime() - last.getTime() < this.cfg.auth.resendCooldownSec * 1000) return null;
      const token = await this.createEmailToken(tx, user.id, 'password_reset', this.cfg.auth.resetTokenTtlMin);
      await writeAudit(tx, { scope: 'platform', actorType: 'anonymous', action: 'user.password_reset_requested', targetType: 'user', targetId: user.id, ip: meta.ip });
      return { to: user.email, ...Templates.passwordReset(user.name, `${this.cfg.publicWebUrl}/reset-password.html#token=${token}`) };
    });
    this.deliver(mail);
  }

  /** BR-05: sets the new password, revokes every session, clears the lockout (BR-03). */
  async confirmPasswordReset(token: string, password: string, meta: RequestMeta): Promise<void> {
    const mail = await withTx(this.db, {}, async (tx) => {
      const user = await this.consumeEmailToken(tx, token, 'password_reset');
      const issues = checkPassword(password, user.email);
      if (issues.length) throw new ApiError(400, 'validation_error', 'Check the highlighted fields.', { issues });
      await this.identity.setPassword(tx, user.id, password);
      await this.identity.clearLockout(tx, user.id); // BR-03: a successful reset ends any sign-in pause
      // The reset link proves control of the inbox, so it also verifies the email.
      await tx.query('UPDATE users SET email_verified_at = COALESCE(email_verified_at, $2), updated_at = $2 WHERE id = $1', [user.id, this.now()]);
      await tx.query(`UPDATE sessions SET revoked_at = $2, revoked_reason = 'password_reset' WHERE user_id = $1 AND revoked_at IS NULL`, [user.id, this.now()]);
      await writeAudit(tx, { scope: 'platform', actorUserId: user.id, actorType: 'user', action: 'user.password_reset', targetType: 'user', targetId: user.id, ip: meta.ip });
      return { to: user.email, ...Templates.passwordChanged(user.name) };
    });
    this.deliver(mail);
  }

  // ------------------------------------------------------------------ sign-in and sessions

  async login(input: { email: string; password: string; client: 'web' | 'desktop'; deviceName?: string }, meta: RequestMeta): Promise<IssuedSession> {
    const now = this.now();
    // Failure counting must be committed even when sign-in fails, so the outcome is returned, not thrown, inside the transaction.
    const outcome = await withTx(this.db, {}, async (tx) => {
      const { rows } = await tx.query<UserRow>(`SELECT ${USER_COLS} FROM users WHERE email_normalized = $1`, [normalizeEmail(input.email)]);
      const user = rows[0] && rows[0].status !== 'deleted' ? rows[0] : undefined;
      const check = await this.identity.checkPassword(tx, user?.id ?? null, input.password, now, meta.ip ?? 'unknown');
      if (!user || check.result === 'wrong') {
        if (user) await writeAudit(tx, { scope: 'platform', actorType: 'anonymous', action: 'user.login_failed', targetType: 'user', targetId: user.id, ip: meta.ip });
        return { kind: 'wrong' as const };
      }
      if (check.result === 'locked') {
        await writeAudit(tx, { scope: 'platform', actorType: 'anonymous', action: 'user.login_locked', targetType: 'user', targetId: user.id, ip: meta.ip, details: { lockedUntil: check.lockedUntil.toISOString() } });
        return { kind: 'locked' as const };
      }
      if (user.status !== 'active') return { kind: 'wrong' as const };
      const session = await this.createSession(tx, user.id, input.client, input.deviceName, meta);
      await writeAudit(tx, { scope: 'platform', actorUserId: user.id, actorType: 'user', action: 'user.login', targetType: 'session', targetId: session.id, ip: meta.ip, details: { client: input.client } });
      return { kind: 'ok' as const, user, session };
    });
    // A paused sign-in answers exactly like a wrong password, so it does not reveal that the account
    // exists (finding 3). The message tells a real user what to do either way.
    if (outcome.kind === 'wrong' || outcome.kind === 'locked') {
      throw new ApiError(401, 'invalid_credentials',
        `Email or password is incorrect. After repeated attempts, sign-in is paused for ${this.cfg.auth.lockoutDurationMin} minutes; you can reset your password instead.`);
    }
    const access = await this.tokens.issue({ userId: outcome.user.id, sessionId: outcome.session.id });
    return { accessToken: access.token, expiresIn: access.expiresIn, refreshToken: outcome.session.refreshToken, user: toUserDto(outcome.user) };
  }

  private async createSession(tx: Tx, userId: string, client: 'web' | 'desktop', deviceName: string | undefined, meta: RequestMeta) {
    const id = newId('ses');
    const refreshToken = randomToken();
    const now = this.now();
    const day = 86_400_000;
    await tx.query(
      `INSERT INTO sessions (id, user_id, family_id, refresh_token_hash, client, device_name, ip, user_agent, created_at, last_seen_at, rotated_at, expires_at, absolute_expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9, $9, $10, $11)`,
      [id, userId, newId('fam'), sha256(refreshToken), client, deviceName ?? null, meta.ip ?? null, meta.userAgent?.slice(0, 300) ?? null, now,
        new Date(now.getTime() + this.cfg.auth.refreshSlidingDays * day), new Date(now.getTime() + this.cfg.auth.refreshAbsoluteDays * day)]);
    return { id, refreshToken };
  }

  /**
   * Rotates a refresh token. Presenting an already-rotated token is treated as theft: the whole
   * session family is revoked. A short grace (5 s) covers two browser tabs refreshing at the same time.
   */
  async refresh(refreshToken: string, meta: RequestMeta): Promise<{ accessToken: string; expiresIn: number; refreshToken: string }> {
    const now = this.now();
    const hash = sha256(refreshToken);
    const result = await withTx(this.db, {}, async (tx) => {
      const current = await tx.query<{ id: string; user_id: string; family_id: string; revoked_at: Date | null; expires_at: Date; absolute_expires_at: Date }>(
        'SELECT id, user_id, family_id, revoked_at, expires_at, absolute_expires_at FROM sessions WHERE refresh_token_hash = $1 FOR UPDATE', [hash]);
      const s = current.rows[0];
      if (!s) {
        const old = await tx.query<{ id: string; user_id: string; family_id: string; rotated_at: Date; revoked_at: Date | null }>(
          'SELECT id, user_id, family_id, rotated_at, revoked_at FROM sessions WHERE previous_refresh_token_hash = $1 FOR UPDATE', [hash]);
        const o = old.rows[0];
        if (o && !o.revoked_at && now.getTime() - o.rotated_at.getTime() > 5_000) {
          await tx.query(`UPDATE sessions SET revoked_at = $2, revoked_reason = 'refresh_reuse' WHERE family_id = $1 AND revoked_at IS NULL`, [o.family_id, now]);
          await writeAudit(tx, { scope: 'platform', actorUserId: o.user_id, actorType: 'system', action: 'session.refresh_reuse_detected', targetType: 'session', targetId: o.id, ip: meta.ip });
        }
        return null;
      }
      if (s.revoked_at || s.expires_at <= now || s.absolute_expires_at <= now) return null;
      const user = await tx.query<{ status: string }>('SELECT status FROM users WHERE id = $1', [s.user_id]);
      if (user.rows[0]?.status !== 'active') return null;
      const next = randomToken();
      const sliding = new Date(Math.min(now.getTime() + this.cfg.auth.refreshSlidingDays * 86_400_000, s.absolute_expires_at.getTime()));
      await tx.query(
        `UPDATE sessions SET previous_refresh_token_hash = refresh_token_hash, refresh_token_hash = $2, rotated_at = $3, last_seen_at = $3, expires_at = $4 WHERE id = $1`,
        [s.id, sha256(next), now, sliding]);
      return { userId: s.user_id, sessionId: s.id, refreshToken: next };
    });
    if (!result) throw new ApiError(401, 'invalid_session', 'Your session has ended. Sign in again.');
    const access = await this.tokens.issue({ userId: result.userId, sessionId: result.sessionId });
    return { accessToken: access.token, expiresIn: access.expiresIn, refreshToken: result.refreshToken };
  }

  /** Revokes the session that owns this refresh token. Unknown tokens are ignored (logout is idempotent). */
  async logoutByRefreshToken(refreshToken: string, meta: RequestMeta): Promise<void> {
    await withTx(this.db, {}, async (tx) => {
      const { rows } = await tx.query<{ id: string; user_id: string }>(
        `UPDATE sessions SET revoked_at = $2, revoked_reason = 'logout' WHERE refresh_token_hash = $1 AND revoked_at IS NULL RETURNING id, user_id`,
        [sha256(refreshToken), this.now()]);
      const s = rows[0];
      if (s) await writeAudit(tx, { scope: 'platform', actorUserId: s.user_id, actorType: 'user', action: 'session.logout', targetType: 'session', targetId: s.id, ip: meta.ip });
    });
  }

  async logoutSession(sessionId: string, userId: string, meta: RequestMeta): Promise<void> {
    await withTx(this.db, {}, async (tx) => {
      const { rowCount } = await tx.query(
        `UPDATE sessions SET revoked_at = $3, revoked_reason = 'logout' WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL`, [sessionId, userId, this.now()]);
      if (rowCount) await writeAudit(tx, { scope: 'platform', actorUserId: userId, actorType: 'user', action: 'session.logout', targetType: 'session', targetId: sessionId, ip: meta.ip });
    });
  }

  /** "Sign out of all devices" (SOW 5.1). */
  async logoutAll(userId: string, meta: RequestMeta): Promise<number> {
    return withTx(this.db, {}, async (tx) => {
      const { rowCount } = await tx.query(
        `UPDATE sessions SET revoked_at = $2, revoked_reason = 'logout_all' WHERE user_id = $1 AND revoked_at IS NULL`, [userId, this.now()]);
      await writeAudit(tx, { scope: 'platform', actorUserId: userId, actorType: 'user', action: 'session.logout_all', targetType: 'user', targetId: userId, ip: meta.ip, details: { sessions: rowCount ?? 0 } });
      return rowCount ?? 0;
    });
  }

  /**
   * Resolves an access token to a live session. The session and user are checked on every request,
   * so sign-out, password reset and account locks take effect at once, not when the JWT expires.
   */
  async authenticate(accessToken: string): Promise<{ user: UserRow; sessionId: string } | null> {
    const claims = await this.tokens.verify(accessToken);
    if (!claims) return null;
    const { rows } = await this.db.query<UserRow & { revoked_at: Date | null; expires_at: Date; absolute_expires_at: Date }>(
      `SELECT u.id, u.email, u.name, u.time_zone, u.email_verified_at, u.status, u.last_org_id, u.created_at,
              s.revoked_at, s.expires_at, s.absolute_expires_at
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.id = $1 AND s.user_id = $2`, [claims.sessionId, claims.userId]);
    const r = rows[0];
    const now = this.now();
    if (!r || r.revoked_at || r.absolute_expires_at <= now || r.status !== 'active') return null;
    return { user: r, sessionId: claims.sessionId };
  }
}
