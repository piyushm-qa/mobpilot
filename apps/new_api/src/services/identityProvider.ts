import bcrypt from "bcrypt";
import { randomBytes } from "crypto";
import { Op, Transaction } from "sequelize";
import { findOneUser, updateUser } from "../repositories/UserRepository";
import {
  createLoginThrottle,
  destroyLoginThrottle,
  findAllLoginThrottle,
  findOneLoginThrottle,
  updateLoginThrottle,
} from "../repositories/LoginThrottleRepository";
import { AUTH } from "../utils/authConfig";

/**
 * Where passwords live. Decision D3 (managed identity provider) is still open, so this strategy
 * interface is the seam: LocalPasswordIdentity keeps bcrypt hashes in users.password today;
 * a provider adapter can implement the same methods later without the routes changing.
 */
export interface IdentityProvider {
  setPassword(userId: string, password: string, transaction: Transaction): Promise<void>;
  /** Checks a password and applies the sign-in throttling rules. */
  checkPassword(userId: string | null, password: string, now: Date, ip: string, transaction: Transaction): Promise<PasswordCheck>;
  clearLockout(userId: string, transaction: Transaction): Promise<void>;
  /** Spends the same time as a real check, for paths that must not answer faster. */
  dummyWork(password: string): Promise<void>;
}

export type PasswordCheck = { result: "ok" } | { result: "wrong" } | { result: "locked"; lockedUntil: Date };

let dummyHash: Promise<string> | undefined;
const getDummyHash = () => (dummyHash ??= bcrypt.hash(randomBytes(16).toString("hex"), AUTH.bcryptCost));

export class LocalPasswordIdentity implements IdentityProvider {
  async setPassword(userId: string, password: string, transaction: Transaction): Promise<void> {
    const hash = await bcrypt.hash(password, AUTH.bcryptCost);
    await updateUser({ password: hash, password_changed_at: new Date() }, { where: { id: userId }, transaction });
  }

  async dummyWork(password: string): Promise<void> {
    await bcrypt.compare(password, await getDummyHash());
  }

  /**
   * Throttling is per account AND client IP, so someone on another network cannot lock the real
   * user out; an account-wide ceiling still stops guessing spread over many IPs. Every path,
   * including the paused one, does the same hashing work.
   */
  async checkPassword(userId: string | null, password: string, now: Date, ip: string, transaction: Transaction): Promise<PasswordCheck> {
    if (!userId) {
      await this.dummyWork(password);
      return { result: "wrong" };
    }
    // Lock the account row: sign-ins for one account are serialised, so the counters stay exact.
    const user = await findOneUser({ where: { id: userId }, attributes: ["id", "password"], lock: transaction.LOCK.UPDATE, transaction });
    const stored = user?.get("password");
    if (!stored) {
      await this.dummyWork(password);
      return { result: "wrong" };
    }
    const windowStart = new Date(now.getTime() - AUTH.lockoutWindowMin * 60_000);
    const here = await findOneLoginThrottle({ where: { user_id: userId, ip }, transaction });
    const recent = await findAllLoginThrottle({
      where: { user_id: userId, first_failed_at: { [Op.gt]: windowStart } },
      attributes: ["failed_count"],
      transaction,
    });
    const total = recent.reduce((sum: number, row: any) => sum + Number(row.get("failed_count")), 0);
    const lockedUntil = here?.get("locked_until") as Date | null | undefined;
    const lockedHere = lockedUntil && lockedUntil > now ? lockedUntil : null;
    if (lockedHere || total >= AUTH.lockoutAccountThreshold) {
      await this.dummyWork(password);
      return { result: "locked", lockedUntil: lockedHere ?? new Date(now.getTime() + AUTH.lockoutWindowMin * 60_000) };
    }

    if (await bcrypt.compare(password, stored)) {
      await destroyLoginThrottle({ where: { user_id: userId, ip }, transaction });
      return { result: "ok" };
    }

    const firstFailed = here?.get("first_failed_at") as Date | null | undefined;
    const inWindow = firstFailed && firstFailed > windowStart;
    const count = inWindow ? Number(here!.get("failed_count")) + 1 : 1;
    const newLockedUntil = count >= AUTH.lockoutThreshold ? new Date(now.getTime() + AUTH.lockoutDurationMin * 60_000) : null;
    const values = { failed_count: count, first_failed_at: inWindow ? firstFailed : now, locked_until: newLockedUntil };
    if (here) await updateLoginThrottle(values, { where: { id: here.get("id") }, transaction });
    else await createLoginThrottle({ user_id: userId, ip, ...values }, { transaction });
    return newLockedUntil ? { result: "locked", lockedUntil: newLockedUntil } : { result: "wrong" };
  }

  async clearLockout(userId: string, transaction: Transaction): Promise<void> {
    await destroyLoginThrottle({ where: { user_id: userId }, transaction });
  }
}

export const identityProvider: IdentityProvider = new LocalPasswordIdentity();
