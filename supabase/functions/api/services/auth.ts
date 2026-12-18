import { type Db, sql, tx } from "../lib/db.ts";
import { env } from "../lib/env.ts";
import { createError } from "../lib/http.ts";
import { randomToken, sameHex, sha256, sixDigits } from "../lib/crypto.ts";
import { AUTH, type CodeClient, type EmailTokenPurpose, type SessionClient, SIGNIN_CODE } from "../lib/constants.ts";
import type { RequestMeta } from "../lib/context.ts";
import { checkPassword as passwordIssues } from "../lib/passwordPolicy.ts";
import { deliver, linkMail, type OutgoingMail } from "../lib/mail.ts";
import * as identity from "./identity.ts";
import { audienceOf, issueAccessToken } from "./tokens.ts";
import { canUsePortal, loadMembership, type MembershipDto, membershipDto } from "./orgAccess.ts";
import { type ClientInfo, createSession, findSessionByRefreshToken, revokeSessions, rotateRefreshToken, type SessionRow } from "./sessions.ts";
import { writeAudit } from "./audit.ts";
import { ADMIN_ROLE_KEYS, isAdmin, loadAdminPrincipal } from "./adminAccess.ts";
import { issuePermit } from "./permit.ts";

/**
 * MobPilot account flows: sign-up, email verification, password reset, sign-in, the admin's
 * emailed code, refresh and sign-out.
 *
 * - No account enumeration: public routes answer the same way, do the same hashing work, and
 *   send mail after the work is done without waiting for the mail server.
 * - Email links carry the token in the URL fragment (#token=), which browsers never send to servers.
 */

export interface UserDto {
  uuid: string;
  email: string;
  first_name: string;
  last_name: string | null;
  name: string;
  time_zone: string;
  email_verified: boolean;
  /** Kept for older clients: the person's organization on /user/self, null elsewhere. */
  last_organization_uuid: string | null;
  created_at: string;
  /** True while the password is a temporary one: the person must choose their own first. */
  must_change_password: boolean;
  /** approved = may use the desktop app; waiting = signed up, the admin hasn't approved yet; off = an admin turned it off. */
  desktop_access: "approved" | "waiting" | "off";
}

export interface IssuedSession {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  user: UserDto;
  /** Signed permit for the desktop app (null for other clients or without a permit key). */
  permit: string | null;
}

export interface RefreshedSession {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  must_change_password: boolean;
  permit: string | null;
}

/** Admin sign-in: the password was right; the emailed code comes next. */
export interface CodeChallenge {
  code_required: true;
  /** Proves this browser passed the password step; sent back with the code. Only its hash is stored. */
  challenge: string;
  expires_in: number;
  /** The address the code went to, partly hidden ("p•••@example.com"). */
  email_hint: string;
}

export interface UserRow {
  id: string;
  uuid: string;
  auth_user_id: string | null;
  email: string;
  email_normalized: string;
  first_name: string;
  last_name: string | null;
  time_zone: string;
  email_verified_at: Date | null;
  is_active: boolean;
  is_suspended: boolean;
  deleted_at: Date | null;
  created_at: Date;
  desktop_access: boolean;
  desktop_access_at: Date | null;
  temp_password_expires_at: Date | null;
  signup_notice_at?: Date | null;
}

export const USER_COLUMNS = [
  "id", "uuid", "auth_user_id", "email", "email_normalized", "first_name", "last_name", "time_zone",
  "email_verified_at", "is_active", "is_suspended", "deleted_at", "created_at", "desktop_access",
  "desktop_access_at", "temp_password_expires_at",
];

export const normalizeEmail = (email: string) => email.trim().toLowerCase();
export const fullName = (u: { first_name: string; last_name: string | null }) => [u.first_name, u.last_name].filter(Boolean).join(" ");
const webLink = (page: string, token?: string) => `${env.PUBLIC_WEB_URL}/${page}${token ? `#token=${token}` : ""}`;
const linkInvalid = () => createError("This link is invalid or has expired. Request a new one.", "LINK_INVALID", 400);

export const toUserDto = (u: UserRow): UserDto => ({
  uuid: u.uuid,
  email: u.email,
  first_name: u.first_name,
  last_name: u.last_name ?? null,
  name: fullName(u),
  time_zone: u.time_zone,
  email_verified: Boolean(u.email_verified_at),
  last_organization_uuid: null,
  created_at: new Date(u.created_at).toISOString(),
  must_change_password: Boolean(u.temp_password_expires_at),
  desktop_access: u.desktop_access ? "approved" : u.desktop_access_at ? "off" : "waiting",
});

/** The permit for a desktop session; other clients get none. */
const permitFor = (u: UserRow, sessionUuid: string, client: SessionClient): Promise<string | null> =>
  client === "desktop"
    ? issuePermit({
      userUuid: u.uuid,
      sessionUuid,
      email: u.email,
      name: fullName(u),
      mustChangePassword: Boolean(u.temp_password_expires_at),
    })
    : Promise.resolve(null);

const ACCOUNT_ERRORS = {
  suspended: () => createError("Your account is suspended. Contact support.", "ACCOUNT_SUSPENDED", 403),
  deleted: () => createError("This account is no longer active. Contact support.", "ACCOUNT_DELETED", 403),
  desktop_access_required: () =>
    createError("This account can't use the MobPilot app. Ask your admin to turn on access.", "DESKTOP_ACCESS_REQUIRED", 403),
} as const;

export const PORTAL_ERRORS = {
  not_portal: () =>
    createError("The organization portal is for organization owners and admins. Use the MobPilot app instead.", "PORTAL_ACCESS_REQUIRED", 403),
  org_suspended: () => createError("Your organization is suspended. Contact MobPilot support.", "ORGANIZATION_SUSPENDED", 403),
} as const;

export const findUserById = async (t: Db, id: string, lock = false): Promise<UserRow | undefined> => {
  const [row] = await t`select ${t(USER_COLUMNS)} from users where id = ${id} and deleted_at is null ${lock ? t`for update` : t``}`;
  return row;
};

const findUserByEmail = async (t: Db, email: string, lock = false): Promise<UserRow | undefined> => {
  const [row] = await t`
    select ${t(USER_COLUMNS)}, signup_notice_at from users
     where email_normalized = ${normalizeEmail(email)} and deleted_at is null
     ${lock ? t`for update` : t``}`;
  return row;
};

const latestTokenAt = async (t: Db, userId: string, purpose: EmailTokenPurpose): Promise<Date | null> => {
  const [last] = await t`
    select created_at from email_tokens where user_id = ${userId} and purpose = ${purpose}
     order by created_at desc limit 1`;
  return last ? new Date(last.created_at) : null;
};

const withinCooldown = (last: Date | null, seconds: number) => Boolean(last && Date.now() - last.getTime() < seconds * 1000);

/** A new link invalidates older unused links of the same purpose. Returns the raw token. */
export const createLinkToken = async (t: Db, userId: string, purpose: EmailTokenPurpose, ttlMin: number) => {
  const now = new Date();
  await t`update email_tokens set used_at = ${now} where user_id = ${userId} and purpose = ${purpose} and used_at is null`;
  const token = randomToken();
  await t`
    insert into email_tokens (user_id, purpose, token_hash, expires_at, created_at)
    values (${userId}, ${purpose}, ${sha256(token)}, ${new Date(now.getTime() + ttlMin * 60_000)}, ${now})`;
  return token;
};

/** Marks a link token used and returns its account, or throws one error for unknown, used or expired links. */
const consumeLinkToken = async (t: Db, token: string, purpose: EmailTokenPurpose): Promise<UserRow> => {
  const [row] = await t`
    select id, user_id, used_at, expires_at from email_tokens
     where token_hash = ${sha256(token)} and purpose = ${purpose}
       for update`;
  if (!row || row.used_at || new Date(row.expires_at) <= new Date()) throw linkInvalid();
  await t`update email_tokens set used_at = ${new Date()} where id = ${row.id}`;
  const user = await findUserById(t, row.user_id);
  if (!user) throw linkInvalid();
  return user;
};

const prepareVerification = async (t: Db, user: UserRow): Promise<OutgoingMail | null> => {
  if (withinCooldown(await latestTokenAt(t, user.id, "verify_email"), AUTH.resendCooldownSec)) return null;
  const token = await createLinkToken(t, user.id, "verify_email", AUTH.verifyTokenTtlHours * 60);
  return linkMail(user.email, "Verify your email for MobPilot", {
    title: "Verify your email",
    firstName: user.first_name,
    message: "Confirm your email to finish creating your MobPilot account.",
    buttonText: "Verify email",
    buttonLink: webLink("verify-email", token),
    note: "The link works once and expires in 24 hours. If you didn't create a MobPilot account, you can ignore this email.",
    illustration: "mail",
  });
};

/** Gives a profile the ordinary member role. */
export const grantMemberRole = async (t: Db, userId: string, byUserId: string | null = null) => {
  await t`
    insert into user_roles (user_id, role_id, created_by, created_at)
    select ${userId}, id, ${byUserId}, now() from roles where key = 'user' and deleted_at is null
    on conflict (user_id, role_id) do nothing`;
};

// ------------------------------------------------------------------ sign-up

/**
 * Always answers the same way, whether or not the email is registered. A new email gets a
 * verification link; a verified one gets an "account exists" notice (once per 15 minutes); an
 * unverified one gets a set-password link, so nobody can claim an address before its owner does.
 */
export const signup = async (
  input: { first_name: string; last_name?: string; email: string; password: string },
  meta: RequestMeta,
): Promise<void> => {
  // Only the admin adds accounts. Said before any work, so it reveals nothing.
  if (env.SIGNUP_MODE === "invite_only") {
    throw createError("Sign-up is closed. Ask your admin to add you.", "SIGNUP_NOT_ALLOWED", 403);
  }
  const known = await tx(async (t) => {
    const existing = await findUserByEmail(t, input.email, true);
    if (!existing) return { known: false as const };
    // Same hashing cost and the same Auth round trip as a real sign-up, so the response time
    // does not reveal the account.
    await identity.dummyWork(t, input.password);
    await identity.lookUpAuthAccount(existing.auth_user_id);
    if (existing.email_verified_at) {
      const last = existing.signup_notice_at ? new Date(existing.signup_notice_at) : null;
      if (last && Date.now() - last.getTime() < AUTH.signupNoticeCooldownMin * 60_000) return { known: true as const, mail: null };
      await t`update users set signup_notice_at = ${new Date()} where id = ${existing.id}`;
      await writeAudit({ actorType: "anonymous", action: "user.signup_existing", targetType: "user", targetUuid: existing.uuid, ip: meta.ip }, t);
      return {
        known: true as const,
        mail: linkMail(existing.email, "You already have a MobPilot account", {
          title: "You already have an account",
          firstName: existing.first_name,
          message: "Someone tried to sign up with this email, but you already have a MobPilot account.",
          buttonText: "Sign in",
          buttonLink: webLink("signin"),
          note: "Forgot your password? Reset it from the sign-in page.",
          illustration: "shield",
        }),
      };
    }
    if (withinCooldown(await latestTokenAt(t, existing.id, "password_reset"), AUTH.resendCooldownSec)) return { known: true as const, mail: null };
    const token = await createLinkToken(t, existing.id, "password_reset", AUTH.resetTokenTtlMin);
    await writeAudit(
      { actorType: "anonymous", action: "user.signup_unverified_existing", targetType: "user", targetUuid: existing.uuid, ip: meta.ip },
      t,
    );
    return {
      known: true as const,
      mail: linkMail(existing.email, "Finish setting up your MobPilot account", {
        title: "Finish setting up your account",
        firstName: input.first_name.trim(),
        message: "An account was started with this email but never verified. If this is you, set your password to finish.",
        buttonText: "Set your password",
        buttonLink: webLink("reset-password", token),
        note: "The link works once and expires in 60 minutes.",
        illustration: "key",
      }),
    };
  });
  if (known.known) {
    deliver(known.mail);
    return;
  }

  // A new address: the Auth account first (its trigger adds the profile), then the rest in one
  // transaction. When that fails, the account is removed again. Two sign-ups racing for the
  // same address: Auth refuses the second, which answers the same way.
  const mail = await identity.withNewAuthAccount(input.email, (authUserId) =>
    tx(async (t) => {
      const now = new Date();
      const [user] = await t`
        update users set
          first_name = ${input.first_name.trim()},
          last_name = ${input.last_name?.trim() || null},
          email = ${input.email.trim()},
          email_normalized = ${normalizeEmail(input.email)},
          is_active = true, is_verified = false, is_suspended = false,
          terms_version = ${AUTH.termsVersion}, terms_accepted_at = ${now},
          created_at = ${now}, updated_at = ${now}
        where auth_user_id = ${authUserId}
        returning ${t(USER_COLUMNS)}`;
      if (!user) throw new Error("the new account has no profile");
      await identity.setPassword(t, user.id, input.password);
      await grantMemberRole(t, user.id);
      await writeAudit({ actorType: "user", actorUserUuid: user.uuid, action: "user.signup", targetType: "user", targetUuid: user.uuid, ip: meta.ip }, t);
      return prepareVerification(t, user);
    })
  );
  deliver(mail);
};

// ------------------------------------------------------------------ email verification

export const verifyEmail = async (token: string, meta: RequestMeta): Promise<void> => {
  const notices = await tx(async (t) => {
    const user = await consumeLinkToken(t, token, "verify_email");
    if (user.email_verified_at) return [];
    const now = new Date();
    await t`update users set email_verified_at = ${now}, is_verified = true, updated_at = ${now} where id = ${user.id}`;
    // Sessions opened before the inbox owner proved control are not trusted.
    await revokeSessions(t, { userId: user.id }, "email_verified");
    await writeAudit({ actorType: "user", actorUserUuid: user.uuid, action: "user.email_verified", targetType: "user", targetUuid: user.uuid, ip: meta.ip }, t);
    return signupNotices(t, user.id);
  });
  deliver(...notices);
};

/**
 * "New sign-up waiting for approval" to every active admin, once the person who signed themselves
 * up has confirmed their email (so a made-up address never reaches the admins). Nobody is told
 * about people an admin added, or who already have desktop access.
 */
const signupNotices = async (t: Db, userId: string): Promise<OutgoingMail[]> => {
  const [person] = await t`select first_name, last_name, email, invited_by, desktop_access, desktop_access_at from users where id = ${userId}`;
  if (!person || person.invited_by || person.desktop_access || person.desktop_access_at) return [];
  const admins = await t`
    select distinct u.email, u.first_name
      from users u
      join user_roles ur on ur.user_id = u.id and ur.deleted_at is null
      join roles r on r.id = ur.role_id and r.key in ${t([...ADMIN_ROLE_KEYS])} and r.deleted_at is null and r.is_active = true
     where u.deleted_at is null and u.is_active = true and u.is_suspended = false`;
  const name = fullName(person);
  return admins.map((admin: { email: string; first_name: string }) =>
    linkMail(admin.email, "New sign-up waiting for approval", {
      title: "New sign-up waiting",
      firstName: admin.first_name,
      message: `${name} (${person.email}) signed up for MobPilot and confirmed their email. Approve them in Users so they can use the desktop app.`,
      buttonText: "Review in Users",
      buttonLink: `${env.ADMIN_PANEL_URL}/users?status=pending`,
      note: "Until you approve them, they can't sign in to the MobPilot app. If you don't know them, delete the account instead.",
      illustration: "bell",
    })
  );
};

/** Same answer for every email. */
export const resendVerification = async (email: string): Promise<void> => {
  const mail = await tx(async (t) => {
    const user = await findUserByEmail(t, email);
    if (!user || user.email_verified_at || user.is_active !== true) return null;
    return prepareVerification(t, user);
  });
  deliver(mail);
};

// ------------------------------------------------------------------ password reset

/** Same answer for every email. */
export const requestPasswordReset = async (email: string, meta: RequestMeta): Promise<void> => {
  const mail = await tx(async (t) => {
    const user = await findUserByEmail(t, email);
    if (!user) return null;
    if (withinCooldown(await latestTokenAt(t, user.id, "password_reset"), AUTH.resendCooldownSec)) return null;
    const token = await createLinkToken(t, user.id, "password_reset", AUTH.resetTokenTtlMin);
    await writeAudit(
      { actorType: "anonymous", action: "user.password_reset_requested", targetType: "user", targetUuid: user.uuid, ip: meta.ip },
      t,
    );
    return linkMail(user.email, "Reset your MobPilot password", {
      title: "Reset your password",
      firstName: user.first_name,
      message: "Use the button to set a new password.",
      buttonText: "Set a new password",
      buttonLink: webLink("reset-password", token),
      note: "The link works once and expires in 60 minutes. Resetting signs you out on every device. If you didn't ask for this, you can ignore this email.",
      illustration: "key",
    });
  });
  deliver(mail);
};

const passwordChangedMail = (user: { email: string; first_name: string; last_name: string | null }): OutgoingMail => ({
  to: user.email,
  subject: "Your MobPilot password was changed",
  template: "password-changed",
  context: { first_name: user.first_name, last_name: user.last_name ?? "" },
});

/** Sets the new password, ends every session, clears any sign-in pause. */
export const confirmPasswordReset = async (token: string, password: string, meta: RequestMeta): Promise<void> => {
  const mail = await tx(async (t) => {
    const user = await consumeLinkToken(t, token, "password_reset");
    const issues = passwordIssues(password, user.email);
    if (issues.length) throw createError("Check the highlighted fields.", "VALIDATION_FAILED", 400, { errors: issues });
    await identity.setPassword(t, user.id, password);
    await identity.clearLockout(t, user.id);
    const now = new Date();
    // The reset link proves control of the inbox, so it verifies the email too, and the person
    // has now chosen their own password, so a temporary one ends.
    await t`
      update users set email_verified_at = ${user.email_verified_at ?? now}, is_verified = true,
                       temp_password_expires_at = null, updated_at = ${now}
       where id = ${user.id}`;
    await revokeSessions(t, { userId: user.id }, "password_reset");
    await writeAudit({ actorType: "user", actorUserUuid: user.uuid, action: "user.password_reset", targetType: "user", targetUuid: user.uuid, ip: meta.ip }, t);
    return passwordChangedMail(user);
  });
  deliver(mail);
};

// ------------------------------------------------------------------ sign-in and sessions

/**
 * Wrong password, unknown email and a paused sign-in all get the same 401, so the answer never
 * reveals whether an account exists. Failure counters commit even though sign-in fails: the
 * outcome is returned from the transaction, not thrown inside it.
 */
export const signin = async (
  input: {
    email: string;
    password: string;
    client: SessionClient;
    device_name?: string;
    client_platform?: string;
    client_version?: string;
    client_build?: string;
  },
  meta: RequestMeta,
): Promise<IssuedSession | CodeChallenge> => {
  const now = new Date();
  const clientInfo: ClientInfo = { platform: input.client_platform, version: input.client_version, build: input.client_build };
  const outcome = await tx(async (t) => {
    const user = await findUserByEmail(t, input.email);
    const check = await identity.checkPassword(t, user?.id ?? null, input.password, now, meta.ip ?? "unknown");
    if (!user || check.result === "wrong") {
      if (user) {
        await writeAudit({ actorType: "anonymous", action: "user.login_failed", targetType: "user", targetUuid: user.uuid, ip: meta.ip }, t);
      }
      return { kind: "wrong" as const };
    }
    if (check.result === "locked") {
      await writeAudit(
        {
          actorType: "anonymous",
          action: "user.login_locked",
          targetType: "user",
          targetUuid: user.uuid,
          ip: meta.ip,
          details: { locked_until: check.lockedUntil.toISOString() },
        },
        t,
      );
      return { kind: "wrong" as const };
    }
    // The password was right, so the account's state may be told.
    if (user.is_suspended === true) return { kind: "suspended" as const };
    if (user.is_active !== true) return { kind: "deleted" as const };
    if (input.client === "desktop" && user.desktop_access !== true) return { kind: "desktop_access_required" as const };
    if (input.client === "desktop" && (await loadMembership(user.id, t))?.status === "suspended") {
      return { kind: "desktop_access_required" as const };
    }
    if (input.client === "admin_web" && !isAdmin(await loadAdminPrincipal(user.id, t))) {
      await writeAudit(
        { actorType: "user", actorUserUuid: user.uuid, action: "admin.login_refused", targetType: "user", targetUuid: user.uuid, ip: meta.ip },
        t,
      );
      return { kind: "not_admin" as const };
    }
    if (input.client === "portal_web") {
      const membership = await loadMembership(user.id, t);
      if (!canUsePortal(membership)) {
        await writeAudit(
          { actorType: "user", actorUserUuid: user.uuid, action: "portal.login_refused", targetType: "user", targetUuid: user.uuid, ip: meta.ip },
          t,
        );
        if (membership?.status === "suspended") return { kind: "org_suspended" as const };
        return { kind: "not_portal" as const };
      }
    }
    const tempUntil = user.temp_password_expires_at ? new Date(user.temp_password_expires_at) : null;
    if (tempUntil && tempUntil <= now) return { kind: "temp_expired" as const };
    // The admin panel and the organization portal are on the internet: the session waits for the
    // code emailed now.
    if (input.client === "admin_web" || input.client === "portal_web") {
      const issued = await issueSigninCode(t, user, meta, input.client);
      return { kind: "code" as const, ...issued };
    }
    const { session, refreshToken } = await createSession(t, user.id, input.client, input.device_name, meta, clientInfo);
    await writeAudit(
      {
        actorType: "user",
        actorUserUuid: user.uuid,
        action: "user.login",
        targetType: "session",
        targetUuid: session.uuid,
        ip: meta.ip,
        details: { client: input.client, ...(input.client_version ? { version: input.client_version } : {}) },
      },
      t,
    );
    return { kind: "ok" as const, user, session, refreshToken };
  });
  if (outcome.kind === "suspended" || outcome.kind === "deleted" || outcome.kind === "desktop_access_required") {
    throw ACCOUNT_ERRORS[outcome.kind]();
  }
  if (outcome.kind === "not_admin") throw createError("This account has no admin access.", "ADMIN_ACCESS_REQUIRED", 403);
  if (outcome.kind === "not_portal") throw PORTAL_ERRORS.not_portal();
  if (outcome.kind === "org_suspended") throw PORTAL_ERRORS.org_suspended();
  if (outcome.kind === "temp_expired") {
    throw createError(
      "Your temporary password has expired. Ask your admin to send a new one, or reset your password.",
      "TEMP_PASSWORD_EXPIRED",
      403,
    );
  }
  if (outcome.kind === "code") {
    deliver(outcome.mail);
    return { code_required: true, challenge: outcome.challenge, expires_in: SIGNIN_CODE.ttlMin * 60, email_hint: outcome.emailHint };
  }
  if (outcome.kind !== "ok") {
    throw createError(
      `Email or password is incorrect. After repeated attempts, sign-in is paused for ${AUTH.lockoutDurationMin} minutes; you can reset your password instead.`,
      "INVALID_CREDENTIALS",
      401,
    );
  }
  return issuedSession(outcome.user, outcome.session, outcome.refreshToken, input.client);
};

const issuedSession = async (user: UserRow, session: SessionRow, refreshToken: string, client: SessionClient): Promise<IssuedSession> => {
  const access = await issueAccessToken({ userUuid: user.uuid, sessionUuid: session.uuid }, audienceOf(client));
  return {
    access_token: access.token,
    token_type: "Bearer",
    expires_in: access.expiresIn,
    refresh_token: refreshToken,
    user: toUserDto(user),
    permit: await permitFor(user, session.uuid, client),
  };
};

// ------------------------------------------------------------------ admin sign-in code

/**
 * The second step of admin sign-in: a 6-digit code emailed after the right password. The browser
 * holds a random challenge; the server keeps only hashes of both. A code lives 10 minutes and
 * allows 5 tries; a new code (at most once a minute, 3 times) starts the tries again. Every failure
 * is audited, and the email says where the attempt came from.
 */
const codeHash = (challenge: string, code: string) => sha256(`${challenge}:${code}`);

export const maskEmail = (email: string): string => {
  const at = email.lastIndexOf("@");
  if (at < 1) return "•••";
  return `${email.slice(0, 1)}•••${email.slice(at)}`;
};

const CODE_PLACES: Record<CodeClient, { name: string; place: string }> = {
  admin_web: { name: "admin", place: "the MobPilot admin panel" },
  portal_web: { name: "organization portal", place: "the MobPilot organization portal" },
};

const codeMail = (user: UserRow, code: string, meta: RequestMeta, client: CodeClient): OutgoingMail => ({
  to: user.email,
  subject: `${code} is your MobPilot ${CODE_PLACES[client].name} sign-in code`,
  // The code stays out of queue_logs, like its stored hash keeps it out of sign_in_codes.
  logSubject: `•••••• is your MobPilot ${CODE_PLACES[client].name} sign-in code`,
  template: "sign-in-code",
  context: {
    title: "Your sign-in code",
    first_name: user.first_name,
    message: `Enter this code in ${CODE_PLACES[client].place} to finish signing in.`,
    code,
    minutes: SIGNIN_CODE.ttlMin,
    requested_at: new Date().toUTCString(),
    requested_from: meta.ip ?? "an unknown address",
  },
});

/** The audit actions of each panel's sign-in ("admin.login", "portal.login_code_sent", ...). */
const codeAction = (client: CodeClient, what: string) => `${client === "admin_web" ? "admin" : "portal"}.${what}`;

/** Inside the sign-in transaction: a new challenge and code for this admin or portal sign-in. */
const issueSigninCode = async (t: Db, user: UserRow, meta: RequestMeta, client: CodeClient) => {
  const challenge = randomToken();
  const code = sixDigits();
  const now = new Date();
  await t`
    insert into sign_in_codes (user_id, client, challenge_hash, code_hash, attempts, sends, last_sent_at, expires_at, ip, created_at)
    values (${user.id}, ${client}, ${sha256(challenge)}, ${codeHash(challenge, code)}, 0, 1, ${now},
            ${new Date(now.getTime() + SIGNIN_CODE.ttlMin * 60_000)}, ${meta.ip ? String(meta.ip).slice(0, 64) : null}, ${now})`;
  await writeAudit(
    { actorType: "user", actorUserUuid: user.uuid, action: codeAction(client, "login_code_sent"), targetType: "user", targetUuid: user.uuid, ip: meta.ip },
    t,
  );
  return { challenge, mail: codeMail(user, code, meta, client), emailHint: maskEmail(user.email) };
};

const lockChallenge = async (t: Db, challenge: string) => {
  const [row] = await t`
    select id, user_id, client, code_hash, attempts, sends, last_sent_at, expires_at, used_at
      from sign_in_codes where challenge_hash = ${sha256(challenge)} for update`;
  const usable = row && !row.used_at && new Date(row.expires_at) > new Date() && Number(row.attempts) < SIGNIN_CODE.maxAttempts;
  return usable ? row : null;
};

const codeExpired = () => createError("This code has expired. Sign in again to get a new one.", "CODE_EXPIRED", 400);

/**
 * Checks the code; a right one opens the admin or portal session (whichever the password step was
 * for), as a password-only sign-in would. A challenge only works for the client it was made for.
 */
export const verifySigninCode = async (
  input: { challenge: string; code: string; client?: CodeClient },
  meta: RequestMeta,
): Promise<IssuedSession & { client: CodeClient }> => {
  const now = new Date();
  const outcome = await tx(async (t) => {
    const row = await lockChallenge(t, input.challenge);
    if (!row) return { kind: "expired" as const };
    const client = row.client as CodeClient;
    if (input.client && input.client !== client) return { kind: "expired" as const };
    const user = await findUserById(t, row.user_id);
    if (!sameHex(codeHash(input.challenge, input.code), row.code_hash)) {
      const attempts = Number(row.attempts) + 1;
      const dead = attempts >= SIGNIN_CODE.maxAttempts;
      await t`update sign_in_codes set attempts = ${attempts}, used_at = ${dead ? now : null} where id = ${row.id}`;
      if (user) {
        await writeAudit(
          { actorType: "anonymous", action: codeAction(client, "login_code_wrong"), targetType: "user", targetUuid: user.uuid, ip: meta.ip, details: { attempts } },
          t,
        );
      }
      return dead ? { kind: "expired" as const } : { kind: "wrong" as const, left: SIGNIN_CODE.maxAttempts - attempts };
    }
    await t`update sign_in_codes set used_at = ${now} where id = ${row.id}`;
    // The account may have changed in the minutes since the password step.
    if (!user || user.is_active !== true) return { kind: "deleted" as const };
    if (user.is_suspended === true) return { kind: "suspended" as const };
    if (client === "admin_web" && !isAdmin(await loadAdminPrincipal(user.id, t))) return { kind: "not_admin" as const };
    if (client === "portal_web") {
      const membership = await loadMembership(user.id, t);
      if (membership?.status === "suspended") return { kind: "org_suspended" as const };
      if (!canUsePortal(membership)) return { kind: "not_portal" as const };
    }
    const tempUntil = user.temp_password_expires_at ? new Date(user.temp_password_expires_at) : null;
    if (tempUntil && tempUntil <= now) return { kind: "temp_expired" as const };
    const { session, refreshToken } = await createSession(t, user.id, client, undefined, meta, {});
    await writeAudit(
      {
        actorType: "user",
        actorUserUuid: user.uuid,
        action: codeAction(client, "login"),
        targetType: "session",
        targetUuid: session.uuid,
        ip: meta.ip,
        details: { client, code: true },
      },
      t,
    );
    return { kind: "ok" as const, user, session, refreshToken, client };
  });
  if (outcome.kind === "expired") throw codeExpired();
  if (outcome.kind === "wrong") {
    throw createError(`That code isn't right. ${outcome.left} ${outcome.left === 1 ? "try" : "tries"} left.`, "CODE_WRONG", 400, {
      tries_left: outcome.left,
    });
  }
  if (outcome.kind === "suspended" || outcome.kind === "deleted") throw ACCOUNT_ERRORS[outcome.kind]();
  if (outcome.kind === "not_admin") throw createError("This account has no admin access.", "ADMIN_ACCESS_REQUIRED", 403);
  if (outcome.kind === "not_portal") throw PORTAL_ERRORS.not_portal();
  if (outcome.kind === "org_suspended") throw PORTAL_ERRORS.org_suspended();
  if (outcome.kind === "temp_expired") throw createError("Your temporary password has expired. Reset your password.", "TEMP_PASSWORD_EXPIRED", 403);
  return { ...(await issuedSession(outcome.user, outcome.session, outcome.refreshToken, outcome.client)), client: outcome.client };
};

/** A new code for the same challenge: at most once a minute and 3 times; the tries start again. */
export const resendSigninCode = async (challenge: string, meta: RequestMeta): Promise<{ expires_in: number }> => {
  const now = new Date();
  const outcome = await tx(async (t) => {
    const row = await lockChallenge(t, challenge);
    if (!row) return { kind: "expired" as const };
    const waitSec = Math.ceil((new Date(row.last_sent_at).getTime() + SIGNIN_CODE.resendCooldownSec * 1000 - now.getTime()) / 1000);
    if (waitSec > 0) return { kind: "wait" as const, waitSec };
    if (Number(row.sends) >= SIGNIN_CODE.maxSends) return { kind: "too_many" as const };
    const user = await findUserById(t, row.user_id);
    if (!user || user.is_active !== true || user.is_suspended) return { kind: "expired" as const };
    const client = row.client as CodeClient;
    const code = sixDigits();
    await t`
      update sign_in_codes set code_hash = ${codeHash(challenge, code)}, attempts = 0, sends = sends + 1,
             last_sent_at = ${now}, expires_at = ${new Date(now.getTime() + SIGNIN_CODE.ttlMin * 60_000)}
       where id = ${row.id}`;
    await writeAudit(
      {
        actorType: "user",
        actorUserUuid: user.uuid,
        action: codeAction(client, "login_code_sent"),
        targetType: "user",
        targetUuid: user.uuid,
        ip: meta.ip,
        details: { resend: true },
      },
      t,
    );
    return { kind: "sent" as const, mail: codeMail(user, code, meta, client) };
  });
  if (outcome.kind === "expired") throw codeExpired();
  if (outcome.kind === "too_many") throw createError("Too many codes for this sign-in. Sign in again.", "CODE_EXPIRED", 400);
  if (outcome.kind === "wait") {
    const error = createError(`Wait ${outcome.waitSec} seconds before asking for a new code.`, "RATE_LIMITED", 429, { retry_after: outcome.waitSec });
    error.retryAfterSec = outcome.waitSec;
    throw error;
  }
  deliver(outcome.mail);
  return { expires_in: SIGNIN_CODE.ttlMin * 60 };
};

/**
 * Rotates the refresh token. A session ended because of the account's state says why
 * (ACCOUNT_SUSPENDED, ACCOUNT_DELETED, DESKTOP_ACCESS_REQUIRED), so the app can tell the person;
 * anything else is the same 401.
 */
export const refresh = async (presented: string, client: SessionClient, meta: RequestMeta): Promise<RefreshedSession> => {
  const result = await rotateRefreshToken(presented, client, meta);
  if (result.kind === "suspended" || result.kind === "deleted" || result.kind === "desktop_access_required") {
    throw ACCOUNT_ERRORS[result.kind]();
  }
  if (result.kind !== "ok") throw createError("Your session has ended. Sign in again.", "UNAUTHENTICATED", 401);
  const access = await issueAccessToken({ userUuid: result.userUuid, sessionUuid: result.sessionUuid }, audienceOf(client));
  let permit: string | null = null;
  if (client === "desktop") {
    const user = await findUserById(sql, result.userId);
    permit = user ? await permitFor(user, result.sessionUuid, client) : null;
  }
  return {
    access_token: access.token,
    token_type: "Bearer",
    expires_in: access.expiresIn,
    refresh_token: result.refreshToken,
    must_change_password: result.mustChangePassword,
    permit,
  };
};

/**
 * The signed-in person changes their password (and so ends a temporary one). A wrong current
 * password is a 400, never a 401, so the app does not take it for an ended session. The person's
 * other sessions end; this one stays.
 */
export const changePassword = async (
  actor: { id: string; uuid: string; sessionId: string; sessionUuid: string; client: SessionClient },
  input: { current_password: string; new_password: string },
  meta: RequestMeta,
): Promise<{ user: UserDto; permit: string | null }> => {
  const now = new Date();
  const outcome = await tx(async (t) => {
    const user = await findUserById(t, actor.id, true);
    if (!user) return { kind: "gone" as const };
    const check = await identity.checkPassword(t, user.id, input.current_password, now, meta.ip ?? "unknown");
    if (check.result !== "ok") {
      await writeAudit(
        { actorType: "user", actorUserUuid: actor.uuid, action: "user.password_change_failed", targetType: "user", targetUuid: actor.uuid, ip: meta.ip },
        t,
      );
      return check.result === "locked" ? { kind: "locked" as const } : { kind: "wrong" as const };
    }
    const issues = passwordIssues(input.new_password, user.email);
    if (input.new_password === input.current_password) {
      issues.push({ field: "new_password", message: "Choose a password different from your current one" });
    }
    if (issues.length) return { kind: "invalid" as const, issues };

    await identity.setPassword(t, user.id, input.new_password);
    await identity.clearLockout(t, user.id);
    // A temporary password came by email, so choosing a new one also proves the inbox.
    await t`
      update users set temp_password_expires_at = null, email_verified_at = ${user.email_verified_at ?? now},
                       is_verified = true, updated_at = ${now}
       where id = ${user.id}`;
    const ended = await revokeSessions(t, { userId: user.id, exceptSessionId: actor.sessionId }, "password_changed");
    await writeAudit(
      {
        actorType: "user",
        actorUserUuid: actor.uuid,
        action: "user.password_changed",
        targetType: "user",
        targetUuid: actor.uuid,
        ip: meta.ip,
        details: { was_temporary: Boolean(user.temp_password_expires_at), other_sessions_ended: ended },
      },
      t,
    );
    const full = await findUserById(t, user.id);
    return { kind: "ok" as const, user: full! };
  });
  if (outcome.kind === "gone") throw createError("Sign in to continue.", "UNAUTHENTICATED", 401);
  if (outcome.kind === "wrong") throw createError("Your current password is incorrect.", "INVALID_CURRENT_PASSWORD", 400);
  if (outcome.kind === "locked") {
    throw createError(`Too many wrong passwords. Try again in ${AUTH.lockoutDurationMin} minutes.`, "INVALID_CURRENT_PASSWORD", 400);
  }
  if (outcome.kind === "invalid") throw createError("Check the highlighted fields.", "VALIDATION_FAILED", 400, { errors: outcome.issues });
  deliver(passwordChangedMail(outcome.user));
  return { user: toUserDto(outcome.user), permit: await permitFor(outcome.user, actor.sessionUuid, actor.client) };
};

/** Ends the session that owns this refresh token. Unknown tokens are ignored: logout is idempotent. */
export const logoutByRefreshToken = async (presented: string, meta: RequestMeta): Promise<void> => {
  await tx(async (t) => {
    const session = await findSessionByRefreshToken(t, presented);
    if (!session) return;
    await revokeSessions(t, { userId: session.user_id, sessionId: session.id }, "logout");
    const [user] = await t`select uuid from users where id = ${session.user_id}`;
    await writeAudit(
      { actorType: "user", actorUserUuid: user?.uuid, action: "session.logout", targetType: "session", targetUuid: session.uuid, ip: meta.ip },
      t,
    );
  });
};

/** "Sign out of all devices". */
export const logoutAll = (user: { id: string; uuid: string }, meta: RequestMeta): Promise<number> =>
  tx(async (t) => {
    const count = await revokeSessions(t, { userId: user.id }, "logout_all");
    await writeAudit(
      { actorType: "user", actorUserUuid: user.uuid, action: "session.logout_all", targetType: "user", targetUuid: user.uuid, ip: meta.ip, details: { sessions: count } },
      t,
    );
    return count;
  });

/** The signed-in account, as the /user/self route returns it, with the organization it belongs to (or null). */
export const getSelf = async (userId: string): Promise<UserDto & { organization: MembershipDto | null }> => {
  const user = await findUserById(sql, userId);
  if (!user) throw createError("Sign in to continue.", "UNAUTHENTICATED", 401);
  const membership = await loadMembership(user.id);
  return { ...toUserDto(user), last_organization_uuid: membership?.organization_uuid ?? null, organization: membershipDto(membership) };
};
