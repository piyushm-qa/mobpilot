import { type Db, sql } from "../lib/db.ts";
import { env } from "../lib/env.ts";
import { AUTH } from "../lib/constants.ts";
import { AppError } from "../lib/http.ts";

/**
 * Where accounts and passwords live: Supabase Auth (auth.users). Each MobPilot profile
 * (public.users) points at its Auth account, made by the on_auth_user_created trigger.
 *
 * - Accounts are made and their email changed through the Auth admin API, the supported way, so
 *   Supabase's own records stay whole.
 * - Passwords are bcrypt hashes in auth.users.encrypted_password, set and checked here with
 *   pgcrypto inside the request's transaction, so a password change commits or rolls back with the
 *   rest. Sign-in never goes through Supabase Auth: MobPilot keeps its own sessions (sessions.ts),
 *   whose rules Supabase's sessions can't express (grace windows, admin lifetimes, end reasons).
 */

export type PasswordCheck = { result: "ok" } | { result: "wrong" } | { result: "locked"; lockedUntil: Date };

const adminApi = async (path: string, init: { method: string; body?: unknown }) => {
  const res = await fetch(`${env.SUPABASE_URL}/auth/v1/admin/${path}`, {
    method: init.method,
    headers: {
      apikey: env.SERVICE_ROLE_KEY,
      authorization: `Bearer ${env.SERVICE_ROLE_KEY}`,
      "content-type": "application/json",
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(15_000),
  });
  // deno-lint-ignore no-explicit-any
  const body: any = await res.json().catch(() => ({}));
  return { status: res.status, body };
};

const unavailable = () => new AppError("Accounts are out of reach for a moment. Try again shortly.", "SERVICE_UNAVAILABLE", 503);

// deno-lint-ignore no-explicit-any
const emailTaken = (status: number, body: any) =>
  status === 422 && (body?.error_code === "email_exists" || /already (been )?registered|already exists/i.test(String(body?.msg ?? "")));

/** Whether another Auth account has this address (Auth keeps addresses in lower case). */
const addressInUse = async (email: string, exceptId: string | null = null): Promise<boolean> => {
  const [row] = await sql`
    select 1 from auth.users
     where lower(email) = ${email.trim().toLowerCase()} and (${exceptId}::uuid is null or id <> ${exceptId}::uuid)
     limit 1`;
  return Boolean(row);
};

/**
 * Makes the Auth account for a new person; the trigger adds the profile in the same commit. Returns
 * null when the address already has an Auth account. Until setPassword, its password is a random one
 * that Supabase Auth makes and nobody knows.
 */
export const createAuthAccount = async (email: string): Promise<string | null> => {
  const { status, body } = await adminApi("users", { method: "POST", body: { email: email.trim(), email_confirm: true } });
  if (emailTaken(status, body)) return null;
  if (status >= 300 || typeof body?.id !== "string") {
    // Two requests racing for one address: Auth's unique index refuses the second with a 500.
    if (await addressInUse(email)) return null;
    console.error(`[identity] creating an account failed: ${status} ${body?.error_code ?? ""}`);
    throw unavailable();
  }
  return body.id;
};

/** Undoes createAuthAccount when the rest of the work failed: the profile and the Auth account go. */
export const removeNewAuthAccount = async (authUserId: string) => {
  try {
    await sql.begin(async (t: Db) => {
      await t`delete from users where auth_user_id = ${authUserId}`;
      await t`delete from auth.users where id = ${authUserId}`;
    });
  } catch (error) {
    console.error(`[identity] could not remove the half-made account ${authUserId}:`, error);
  }
};

/**
 * Runs `fn` with a new Auth account and its profile. When fn throws, the account and profile are
 * removed again, so a failed invite or sign-up leaves nothing behind.
 */
export const withNewAuthAccount = async <T>(email: string, fn: (authUserId: string) => Promise<T>): Promise<T | null> => {
  const authUserId = await createAuthAccount(email);
  if (!authUserId) return null;
  try {
    return await fn(authUserId);
  } catch (error) {
    await removeNewAuthAccount(authUserId);
    throw error;
  }
};

/**
 * Reads an Auth account and ignores the answer: sign-up for a known address makes the same round
 * trip as for a new one, so the response time does not reveal the account.
 */
export const lookUpAuthAccount = async (authUserId: string | null): Promise<void> => {
  try {
    await adminApi(`users/${encodeURIComponent(authUserId ?? crypto.randomUUID())}`, { method: "GET" });
  } catch {
    // Only the time matters here.
  }
};

/** Changes the sign-in address of an Auth account. False when another account has that address. */
export const changeAuthEmail = async (authUserId: string, email: string): Promise<boolean> => {
  const { status, body } = await adminApi(`users/${encodeURIComponent(authUserId)}`, {
    method: "PUT",
    body: { email: email.trim(), email_confirm: true },
  });
  if (emailTaken(status, body)) return false;
  if (status >= 300) {
    if (await addressInUse(email, authUserId)) return false;
    console.error(`[identity] changing an account's email failed: ${status} ${body?.error_code ?? ""}`);
    throw unavailable();
  }
  return true;
};

/** Deletes the Auth account (its Supabase sessions and identities go with it); the profile stays. */
export const deleteAuthAccount = async (t: Db, authUserId: string | null) => {
  if (!authUserId) return;
  await t`delete from auth.users where id = ${authUserId}`;
};

export const setPassword = async (t: Db, userId: string, password: string): Promise<void> => {
  const [row] = await t`select auth_user_id from users where id = ${userId}`;
  if (!row?.auth_user_id) throw new Error("this profile has no Auth account");
  const updated = await t`
    update auth.users
       set encrypted_password = extensions.crypt(${password}, extensions.gen_salt('bf', ${env.BCRYPT_COST})),
           updated_at = now()
     where id = ${row.auth_user_id}`;
  if (Number(updated.count) !== 1) throw new Error("the Auth account is missing");
  await t`update users set password_changed_at = now() where id = ${userId}`;
};

/** Spends the same time as a real check, for paths that must not answer faster. */
export const dummyWork = async (t: Db, password: string): Promise<void> => {
  await t`select extensions.crypt(${password}, extensions.gen_salt('bf', ${env.BCRYPT_COST}))`;
};

/**
 * Checks a password and applies the sign-in throttling rules. Throttling is per account AND client
 * address, so someone on another network cannot lock the real user out; an account-wide ceiling
 * still stops guessing spread over many addresses. Every path, the paused one too, does the same
 * hashing work.
 */
export const checkPassword = async (
  t: Db,
  userId: string | null,
  password: string,
  now: Date,
  ip: string,
): Promise<PasswordCheck> => {
  if (!userId) {
    await dummyWork(t, password);
    return { result: "wrong" };
  }
  // Lock the profile row: sign-ins for one account are serialised, so the counters stay exact.
  const [user] = await t`
    select u.id, u.auth_user_id, coalesce(a.encrypted_password, '') <> '' as has_password
      from users u left join auth.users a on a.id = u.auth_user_id
     where u.id = ${userId}
       for update of u`;
  if (!user?.has_password) {
    await dummyWork(t, password);
    return { result: "wrong" };
  }
  const windowStart = new Date(now.getTime() - AUTH.lockoutWindowMin * 60_000);
  const [here] = await t`select id, failed_count, first_failed_at, locked_until from login_throttles where user_id = ${userId} and ip = ${ip}`;
  const [{ total }] = await t`
    select coalesce(sum(failed_count), 0)::int as total
      from login_throttles where user_id = ${userId} and first_failed_at > ${windowStart}`;
  const lockedUntil = here?.locked_until as Date | null | undefined;
  const lockedHere = lockedUntil && new Date(lockedUntil) > now ? new Date(lockedUntil) : null;
  if (lockedHere || Number(total) >= AUTH.lockoutAccountThreshold) {
    await dummyWork(t, password);
    return { result: "locked", lockedUntil: lockedHere ?? new Date(now.getTime() + AUTH.lockoutWindowMin * 60_000) };
  }

  const [{ ok }] = await t`
    select extensions.crypt(${password}, encrypted_password) = encrypted_password as ok
      from auth.users where id = ${user.auth_user_id}`;
  if (ok === true) {
    await t`delete from login_throttles where user_id = ${userId} and ip = ${ip}`;
    return { result: "ok" };
  }

  const firstFailed = here?.first_failed_at ? new Date(here.first_failed_at) : null;
  const inWindow = Boolean(firstFailed && firstFailed > windowStart);
  const count = inWindow ? Number(here.failed_count) + 1 : 1;
  const newLockedUntil = count >= AUTH.lockoutThreshold ? new Date(now.getTime() + AUTH.lockoutDurationMin * 60_000) : null;
  const first = inWindow ? firstFailed : now;
  if (here) {
    await t`update login_throttles set failed_count = ${count}, first_failed_at = ${first}, locked_until = ${newLockedUntil} where id = ${here.id}`;
  } else {
    await t`insert into login_throttles (user_id, ip, failed_count, first_failed_at, locked_until)
            values (${userId}, ${ip}, ${count}, ${first}, ${newLockedUntil})`;
  }
  return newLockedUntil ? { result: "locked", lockedUntil: newLockedUntil } : { result: "wrong" };
};

export const clearLockout = async (t: Db, userId: string): Promise<void> => {
  await t`delete from login_throttles where user_id = ${userId}`;
};
