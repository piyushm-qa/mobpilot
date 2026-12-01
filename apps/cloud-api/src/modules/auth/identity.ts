import type { Tx } from '../../db/pool.js';
import { dummyPasswordHash, hashPassword, verifyPassword } from '../../lib/crypto.js';

/**
 * Where passwords live. Decision D3 (managed identity provider) is still open, so this
 * interface is the seam: today `LocalPasswordIdentity` stores scrypt hashes in Postgres;
 * later an adapter for the chosen provider implements the same methods and the routes do not change.
 */
export interface IdentityProvider {
  setPassword(tx: Tx, userId: string, password: string): Promise<void>;
  /** Checks a password and applies the sign-in throttling rules. */
  checkPassword(tx: Tx, userId: string | null, password: string, now: Date, ip: string): Promise<PasswordCheck>;
  clearLockout(tx: Tx, userId: string): Promise<void>;
  /** Spends the same time as a real password hash. Used on paths that must not be faster. */
  dummyWork(password: string): Promise<void>;
}

export type PasswordCheck =
  | { result: 'ok' }
  | { result: 'wrong' }
  | { result: 'locked'; lockedUntil: Date };

export interface LockoutRules {
  /** Failures from one IP for one account before that IP is paused (BR-03). */
  threshold: number;
  /** Failures across all IPs for one account before every sign-in is paused (stops distributed guessing). */
  accountThreshold: number;
  windowMin: number;
  durationMin: number;
}

export class LocalPasswordIdentity implements IdentityProvider {
  constructor(private readonly costLog2: number, private readonly rules: LockoutRules) {}

  async setPassword(tx: Tx, userId: string, password: string): Promise<void> {
    const hash = await hashPassword(password, this.costLog2);
    await tx.query(
      `INSERT INTO local_credentials (user_id, password_hash, password_changed_at)
       VALUES ($1, $2, now())
       ON CONFLICT (user_id) DO UPDATE SET password_hash = EXCLUDED.password_hash, password_changed_at = now()`,
      [userId, hash],
    );
  }

  async dummyWork(password: string): Promise<void> {
    await verifyPassword(password, await dummyPasswordHash(this.costLog2));
  }

  /**
   * Throttling is per account AND client IP, so someone on another network cannot lock the real user
   * out. An account-wide ceiling still stops guessing spread over many IPs. Every path, including the
   * paused one, does the same hashing work, and callers report all failures the same way.
   */
  async checkPassword(tx: Tx, userId: string | null, password: string, now: Date, ip: string): Promise<PasswordCheck> {
    if (!userId) {
      await this.dummyWork(password);
      return { result: 'wrong' };
    }
    // Lock the credential row: serialises sign-ins for one account so the counters stay exact.
    const cred = await tx.query<{ password_hash: string }>(
      'SELECT password_hash FROM local_credentials WHERE user_id = $1 FOR UPDATE', [userId]);
    if (!cred.rows[0]) {
      await this.dummyWork(password);
      return { result: 'wrong' };
    }
    const windowStart = new Date(now.getTime() - this.rules.windowMin * 60_000);
    const here = await tx.query<{ failed_count: number; first_failed_at: Date | null; locked_until: Date | null }>(
      'SELECT failed_count, first_failed_at, locked_until FROM login_throttle WHERE user_id = $1 AND ip = $2', [userId, ip]);
    const total = await tx.query<{ n: string }>(
      'SELECT COALESCE(SUM(failed_count), 0) AS n FROM login_throttle WHERE user_id = $1 AND first_failed_at > $2', [userId, windowStart]);
    const row = here.rows[0];
    const lockedHere = row?.locked_until && row.locked_until > now ? row.locked_until : null;
    const lockedAll = Number(total.rows[0]!.n) >= this.rules.accountThreshold;
    if (lockedHere || lockedAll) {
      await this.dummyWork(password);
      return { result: 'locked', lockedUntil: lockedHere ?? new Date(now.getTime() + this.rules.windowMin * 60_000) };
    }

    if (await verifyPassword(password, cred.rows[0].password_hash)) {
      await tx.query('DELETE FROM login_throttle WHERE user_id = $1 AND ip = $2', [userId, ip]);
      return { result: 'ok' };
    }

    const inWindow = row?.first_failed_at && row.first_failed_at > windowStart;
    const count = inWindow ? row!.failed_count + 1 : 1;
    const firstFailed = inWindow ? row!.first_failed_at : now;
    const lockedUntil = count >= this.rules.threshold ? new Date(now.getTime() + this.rules.durationMin * 60_000) : null;
    await tx.query(
      `INSERT INTO login_throttle (user_id, ip, failed_count, first_failed_at, locked_until) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id, ip) DO UPDATE SET failed_count = $3, first_failed_at = $4, locked_until = $5`,
      [userId, ip, count, firstFailed, lockedUntil]);
    return lockedUntil ? { result: 'locked', lockedUntil } : { result: 'wrong' };
  }

  async clearLockout(tx: Tx, userId: string): Promise<void> {
    await tx.query('DELETE FROM login_throttle WHERE user_id = $1', [userId]);
  }
}
