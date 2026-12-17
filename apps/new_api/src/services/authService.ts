import { randomInt, timingSafeEqual } from "crypto";
import { QueryTypes, Transaction } from "sequelize";
import { db } from "../models";
import { createError } from "../helpers/common";
import { randomToken, sha256 } from "../helpers/crypto";
import { EmailTokenPurpose, SessionClient } from "../helpers/constants";
import { queueMail } from "../helpers/sendEmail";
import { checkPassword } from "../helpers/passwordPolicy";
import { createUser, findOneUser, updateUser } from "../repositories/UserRepository";
import { createEmailToken, findOneEmailToken, updateEmailToken } from "../repositories/EmailTokenRepository";
import { createUserRole } from "../repositories/UserRoleRepository";
import { findOneRole } from "../repositories/RoleRepository";
import { identityProvider } from "./identityProvider";
import { issueAccessToken } from "./memberTokenService";
import { ClientInfo, createSession, findSessionByRefreshToken, RequestMeta, revokeSessions, rotateRefreshToken } from "./sessionService";
import { writePlatformAudit } from "./auditService";
import { ADMIN_ROLE_KEYS, isAdmin, loadAdminPrincipal } from "./adminAccessService";
import { issuePermit } from "./permitService";
import { AUTH } from "../utils/authConfig";
import envs from "../utils/envConfig";
import { clock } from "../utils/clock";
import { runAfterResponse } from "../utils/afterResponse";

/**
 * MobPilot account flows, ported from apps/cloud-api/src/modules/auth/service.ts:
 * sign-up, email verification, password reset, sign-in, refresh and sign-out.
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

/** Admin sign-in when ADMIN_SIGNIN_CODE is on: the password was right; the emailed code comes next. */
export interface CodeChallenge {
  code_required: true;
  /** Proves this browser passed the password step; sent back with the code. Only its hash is stored. */
  challenge: string;
  expires_in: number;
  /** The address the code went to, partly hidden ("p•••@example.com"). */
  email_hint: string;
}

export interface OutgoingMail {
  to: string;
  subject: string;
  template: "index" | "password-changed" | "sign-in-code";
  context: Record<string, unknown>;
}

const USER_ATTRIBUTES = [
  "id", "uuid", "email", "email_normalized", "first_name", "last_name", "time_zone",
  "email_verified_at", "is_active", "is_suspended", "deleted_at", "last_organization_id", "created_at",
  "desktop_access", "desktop_access_at", "temp_password_expires_at",
];

export const normalizeEmail = (email: string) => email.trim().toLowerCase();
const fullName = (u: any) => [u.get("first_name"), u.get("last_name")].filter(Boolean).join(" ");
const webLink = (page: string, token?: string) => `${envs.PUBLIC_WEB_URL}/${page}${token ? `#token=${token}` : ""}`;
const linkInvalid = () => createError("This link is invalid or has expired. Request a new one.", "LINK_INVALID", 400);

const withLastOrganization = { model: db.Organization, as: "lastOrganization", attributes: ["uuid"], required: false };

export const toUserDto = (u: any): UserDto => ({
  uuid: u.get("uuid"),
  email: u.get("email"),
  first_name: u.get("first_name"),
  last_name: u.get("last_name") ?? null,
  name: fullName(u),
  time_zone: u.get("time_zone"),
  email_verified: Boolean(u.get("email_verified_at")),
  last_organization_uuid: u.lastOrganization?.get("uuid") ?? null,
  created_at: new Date(u.get("created_at")).toISOString(),
  must_change_password: Boolean(u.get("temp_password_expires_at")),
  desktop_access: u.get("desktop_access") ? "approved" : u.get("desktop_access_at") ? "off" : "waiting",
});

/** The permit for a desktop session; other clients get none. */
const permitFor = (u: any, sessionUuid: string, client: SessionClient): string | null =>
  client === "desktop"
    ? issuePermit({
        userUuid: u.get("uuid"),
        sessionUuid,
        email: u.get("email"),
        name: fullName(u),
        mustChangePassword: Boolean(u.get("temp_password_expires_at")),
      })
    : null;

const ACCOUNT_ERRORS = {
  suspended: () => createError("Your account is suspended. Contact support.", "ACCOUNT_SUSPENDED", 403),
  deleted: () => createError("This account is no longer active. Contact support.", "ACCOUNT_DELETED", 403),
  desktop_access_required: () =>
    createError("This account can't use the MobPilot app. Ask your admin to turn on access.", "DESKTOP_ACCESS_REQUIRED", 403),
} as const;

/**
 * Sends after the work is done and does not wait, so every public route answers in the same time.
 * Runs as background work of the request (utils/afterResponse.ts), which keeps a serverless
 * function alive until the mail is queued or, in direct mode, sent.
 */
export const deliver = (...mails: Array<OutgoingMail | null>) => {
  for (const mail of mails) {
    if (!mail) continue;
    void runAfterResponse(
      () => queueMail(mail.to, mail.subject, { ...mail.context, year: new Date().getFullYear() }, undefined, undefined, mail.template),
      "queueing an email"
    );
  }
};

type LinkMailCopy = {
  title: string;
  firstName: string;
  message: string;
  buttonText: string;
  buttonLink: string;
  /** The lavender note under the button. */
  note?: string;
  /** shield, key, mail, welcome or bell (src/helpers/templates/images). */
  illustration: string;
};

/** A link email in the general template; the template adds "Hi <first name>," above the message. */
export const linkMail = (to: string, subject: string, copy: LinkMailCopy): OutgoingMail => ({
  to,
  subject,
  template: "index",
  context: {
    title: copy.title,
    subject,
    first_name: copy.firstName,
    message: copy.message,
    buttonText: copy.buttonText,
    buttonLink: copy.buttonLink,
    note: copy.note ?? "",
    illustration: copy.illustration,
  },
});

const findUserByEmail = (email: string, transaction?: Transaction, lock = false) =>
  findOneUser({
    where: { email_normalized: normalizeEmail(email), deleted_at: null },
    attributes: [...USER_ATTRIBUTES, "signup_notice_at"],
    ...(lock && transaction ? { lock: transaction.LOCK.UPDATE } : {}),
    transaction,
  });

const latestTokenAt = async (userId: string, purpose: EmailTokenPurpose, transaction: Transaction): Promise<Date | null> => {
  const last = await findOneEmailToken({
    where: { user_id: userId, purpose },
    order: [["created_at", "DESC"]],
    attributes: ["created_at"],
    transaction,
  });
  return (last?.get("created_at") as Date | undefined) ?? null;
};

const withinCooldown = (last: Date | null, seconds: number) =>
  Boolean(last && clock.now().getTime() - last.getTime() < seconds * 1000);

/** BR-04: a new link invalidates older unused links of the same purpose. Returns the raw token. */
const createLinkToken = async (userId: string, purpose: EmailTokenPurpose, ttlMin: number, transaction: Transaction) => {
  const now = clock.now();
  await updateEmailToken({ used_at: now }, { where: { user_id: userId, purpose, used_at: null }, transaction });
  const token = randomToken();
  await createEmailToken(
    { user_id: userId, purpose, token_hash: sha256(token), expires_at: new Date(now.getTime() + ttlMin * 60_000), created_at: now },
    { transaction }
  );
  return token;
};

/** Marks a link token used and returns its account, or throws one error for unknown, used or expired links. */
const consumeLinkToken = async (token: string, purpose: EmailTokenPurpose, transaction: Transaction) => {
  const row = await findOneEmailToken({
    where: { token_hash: sha256(token), purpose },
    lock: transaction.LOCK.UPDATE,
    transaction,
  });
  if (!row || row.get("used_at") || (row.get("expires_at") as Date) <= clock.now()) throw linkInvalid();
  await updateEmailToken({ used_at: clock.now() }, { where: { id: row.get("id") }, transaction });
  const user = await findOneUser({ where: { id: row.get("user_id"), deleted_at: null }, attributes: USER_ATTRIBUTES, transaction });
  if (!user) throw linkInvalid();
  return user;
};

const prepareVerification = async (user: any, transaction: Transaction): Promise<OutgoingMail | null> => {
  if (withinCooldown(await latestTokenAt(user.get("id"), "verify_email", transaction), AUTH.resendCooldownSec)) return null;
  const token = await createLinkToken(user.get("id"), "verify_email", AUTH.verifyTokenTtlHours * 60, transaction);
  return linkMail(
    user.get("email"),
    "Verify your email for MobPilot",
    {
      title: "Verify your email",
      firstName: user.get("first_name"),
      message: "Confirm your email to finish creating your MobPilot account.",
      buttonText: "Verify email",
      buttonLink: webLink("verify-email", token),
      note: "The link works once and expires in 24 hours. If you didn't create a MobPilot account, you can ignore this email.",
      illustration: "mail",
    }
  );
};

// ------------------------------------------------------------------ sign-up

/**
 * Always answers the same way, whether or not the email is registered. A new email gets a
 * verification link; a verified one gets an "account exists" notice (once per 15 minutes); an
 * unverified one gets a set-password link, so nobody can claim an address before its owner does.
 */
export const signup = async (
  input: { first_name: string; last_name?: string; email: string; password: string },
  meta: RequestMeta
): Promise<void> => {
  // Office setup: only the admin adds accounts. Said before any work, so it reveals nothing.
  if (envs.SIGNUP_MODE === "invite_only") {
    throw createError("Sign-up is closed. Ask your admin to add you.", "SIGNUP_NOT_ALLOWED", 403);
  }
  const mail = await db.sequelize.transaction(async (transaction: Transaction) => {
    const existing = await findUserByEmail(input.email, transaction, true);
    if (existing) {
      // Same hashing cost as a real sign-up, so the response time does not reveal the account.
      await identityProvider.dummyWork(input.password);
      if (existing.get("email_verified_at")) {
        const last = existing.get("signup_notice_at") as Date | null;
        if (last && clock.now().getTime() - last.getTime() < AUTH.signupNoticeCooldownMin * 60_000) return null;
        await updateUser({ signup_notice_at: clock.now() }, { where: { id: existing.get("id") }, transaction });
        await writePlatformAudit(
          { actorType: "anonymous", action: "user.signup_existing", targetType: "user", targetUuid: existing.get("uuid"), ip: meta.ip },
          transaction
        );
        return linkMail(
          existing.get("email"),
          "You already have a MobPilot account",
          {
            title: "You already have an account",
            firstName: existing.get("first_name"),
            message: "Someone tried to sign up with this email, but you already have a MobPilot account.",
            buttonText: "Sign in",
            buttonLink: webLink("signin"),
            note: "Forgot your password? Reset it from the sign-in page.",
            illustration: "shield",
          }
        );
      }
      if (withinCooldown(await latestTokenAt(existing.get("id"), "password_reset", transaction), AUTH.resendCooldownSec)) return null;
      const token = await createLinkToken(existing.get("id"), "password_reset", AUTH.resetTokenTtlMin, transaction);
      await writePlatformAudit(
        { actorType: "anonymous", action: "user.signup_unverified_existing", targetType: "user", targetUuid: existing.get("uuid"), ip: meta.ip },
        transaction
      );
      return linkMail(
        existing.get("email"),
        "Finish setting up your MobPilot account",
        {
          title: "Finish setting up your account",
          firstName: input.first_name.trim(),
          message: "An account was started with this email but never verified. If this is you, set your password to finish.",
          buttonText: "Set your password",
          buttonLink: webLink("reset-password", token),
          note: "The link works once and expires in 60 minutes.",
          illustration: "key",
        }
      );
    }

    const now = clock.now();
    const user = await createUser(
      {
        first_name: input.first_name.trim(),
        last_name: input.last_name?.trim() || null,
        email: input.email.trim(),
        email_normalized: normalizeEmail(input.email),
        password: "!", // replaced below by the identity provider
        is_active: true,
        is_verified: false,
        is_suspended: false,
        terms_version: AUTH.termsVersion,
        terms_accepted_at: now,
        created_at: now,
        updated_at: now,
      },
      { transaction }
    );
    await identityProvider.setPassword(user.get("id"), input.password, transaction);
    const memberRole = await findOneRole({ where: { key: "user", deleted_at: null }, attributes: ["id"], transaction });
    if (memberRole) await createUserRole({ user_id: user.get("id"), role_id: memberRole.get("id") }, { transaction });
    await writePlatformAudit(
      { actorType: "user", actorUserUuid: user.get("uuid"), action: "user.signup", targetType: "user", targetUuid: user.get("uuid"), ip: meta.ip },
      transaction
    );
    return prepareVerification(user, transaction);
  });
  deliver(mail);
};

// ------------------------------------------------------------------ email verification

export const verifyEmail = async (token: string, meta: RequestMeta): Promise<void> => {
  const notices = await db.sequelize.transaction(async (transaction: Transaction) => {
    const user = await consumeLinkToken(token, "verify_email", transaction);
    if (user.get("email_verified_at")) return [];
    const now = clock.now();
    await updateUser({ email_verified_at: now, is_verified: true, updated_at: now }, { where: { id: user.get("id") }, transaction });
    // Sessions opened before the inbox owner proved control are not trusted.
    await revokeSessions({ userId: user.get("id") }, "email_verified", transaction);
    await writePlatformAudit(
      { actorType: "user", actorUserUuid: user.get("uuid"), action: "user.email_verified", targetType: "user", targetUuid: user.get("uuid"), ip: meta.ip },
      transaction
    );
    return signupNotices(user.get("id"), transaction);
  });
  deliver(...notices);
};

/**
 * "New sign-up waiting for approval" to every active admin, once the person who signed themselves
 * up has confirmed their email (so a made-up address never reaches the admins). Nobody is told
 * about people an admin added, or who already have desktop access.
 */
const signupNotices = async (userId: string, transaction: Transaction): Promise<OutgoingMail[]> => {
  const person = await findOneUser({
    where: { id: userId },
    attributes: ["first_name", "last_name", "email", "invited_by", "desktop_access", "desktop_access_at"],
    transaction,
  });
  if (!person || person.get("invited_by") || person.get("desktop_access") || person.get("desktop_access_at")) return [];
  const admins = (await db.sequelize.query(
    `SELECT DISTINCT u.email, u.first_name
       FROM users u
       JOIN user_roles ur ON ur.user_id = u.id AND ur.deleted_at IS NULL
       JOIN roles r ON r.id = ur.role_id AND r.key IN (:roles) AND r.deleted_at IS NULL AND r.is_active = true
      WHERE u.deleted_at IS NULL AND u.is_active = true AND u.is_suspended = false`,
    { replacements: { roles: [...ADMIN_ROLE_KEYS] }, type: QueryTypes.SELECT, transaction }
  )) as Array<{ email: string; first_name: string }>;
  const name = fullName(person);
  return admins.map((admin) =>
    linkMail(admin.email, "New sign-up waiting for approval", {
      title: "New sign-up waiting",
      firstName: admin.first_name,
      message: `${name} (${person.get("email")}) signed up for MobPilot and confirmed their email. Approve them in Users so they can use the desktop app.`,
      buttonText: "Review in Users",
      buttonLink: `${envs.ADMIN_PANEL_URL}/users?status=pending`,
      note: "Until you approve them, they can't sign in to the MobPilot app. If you don't know them, delete the account instead.",
      illustration: "bell",
    })
  );
};

/** Same answer for every email. */
export const resendVerification = async (email: string): Promise<void> => {
  const mail = await db.sequelize.transaction(async (transaction: Transaction) => {
    const user = await findUserByEmail(email, transaction);
    if (!user || user.get("email_verified_at") || user.get("is_active") !== true) return null;
    return prepareVerification(user, transaction);
  });
  deliver(mail);
};

// ------------------------------------------------------------------ password reset

/** Same answer for every email. */
export const requestPasswordReset = async (email: string, meta: RequestMeta): Promise<void> => {
  const mail = await db.sequelize.transaction(async (transaction: Transaction) => {
    const user = await findUserByEmail(email, transaction);
    if (!user) return null;
    if (withinCooldown(await latestTokenAt(user.get("id"), "password_reset", transaction), AUTH.resendCooldownSec)) return null;
    const token = await createLinkToken(user.get("id"), "password_reset", AUTH.resetTokenTtlMin, transaction);
    await writePlatformAudit(
      { actorType: "anonymous", action: "user.password_reset_requested", targetType: "user", targetUuid: user.get("uuid"), ip: meta.ip },
      transaction
    );
    return linkMail(
      user.get("email"),
      "Reset your MobPilot password",
      {
        title: "Reset your password",
        firstName: user.get("first_name"),
        message: "Use the button to set a new password.",
        buttonText: "Set a new password",
        buttonLink: webLink("reset-password", token),
        note: "The link works once and expires in 60 minutes. Resetting signs you out on every device. If you didn't ask for this, you can ignore this email.",
        illustration: "key",
      }
    );
  });
  deliver(mail);
};

/** BR-05: sets the new password, ends every session, clears any sign-in pause (BR-03). */
export const confirmPasswordReset = async (token: string, password: string, meta: RequestMeta): Promise<void> => {
  const mail = await db.sequelize.transaction(async (transaction: Transaction) => {
    const user = await consumeLinkToken(token, "password_reset", transaction);
    const issues = checkPassword(password, user.get("email"));
    if (issues.length) {
      throw createError("Check the highlighted fields.", "VALIDATION_FAILED", 400, { errors: issues });
    }
    await identityProvider.setPassword(user.get("id"), password, transaction);
    await identityProvider.clearLockout(user.get("id"), transaction);
    const now = clock.now();
    // The reset link proves control of the inbox, so it verifies the email too, and the person
    // has now chosen their own password, so a temporary one ends.
    await updateUser(
      { email_verified_at: user.get("email_verified_at") ?? now, is_verified: true, temp_password_expires_at: null, updated_at: now },
      { where: { id: user.get("id") }, transaction }
    );
    await revokeSessions({ userId: user.get("id") }, "password_reset", transaction);
    await writePlatformAudit(
      { actorType: "user", actorUserUuid: user.get("uuid"), action: "user.password_reset", targetType: "user", targetUuid: user.get("uuid"), ip: meta.ip },
      transaction
    );
    return {
      to: user.get("email"),
      subject: "Your MobPilot password was changed",
      template: "password-changed" as const,
      context: { first_name: user.get("first_name"), last_name: user.get("last_name") ?? "" },
    };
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
  meta: RequestMeta
): Promise<IssuedSession | CodeChallenge> => {
  const now = clock.now();
  const clientInfo: ClientInfo = { platform: input.client_platform, version: input.client_version, build: input.client_build };
  const outcome = await db.sequelize.transaction(async (transaction: Transaction) => {
    const user = await findUserByEmail(input.email, transaction);
    const check = await identityProvider.checkPassword(user?.get("id") ?? null, input.password, now, meta.ip ?? "unknown", transaction);
    if (!user || check.result === "wrong") {
      if (user) {
        await writePlatformAudit(
          { actorType: "anonymous", action: "user.login_failed", targetType: "user", targetUuid: user.get("uuid"), ip: meta.ip },
          transaction
        );
      }
      return { kind: "wrong" as const };
    }
    if (check.result === "locked") {
      await writePlatformAudit(
        {
          actorType: "anonymous",
          action: "user.login_locked",
          targetType: "user",
          targetUuid: user.get("uuid"),
          ip: meta.ip,
          details: { locked_until: check.lockedUntil.toISOString() },
        },
        transaction
      );
      return { kind: "wrong" as const };
    }
    // The password was right, so the account's state may be told.
    if (user.get("is_suspended") === true) return { kind: "suspended" as const };
    if (user.get("is_active") !== true) return { kind: "deleted" as const };
    if (input.client === "desktop" && user.get("desktop_access") !== true) return { kind: "desktop_access_required" as const };
    if (input.client === "admin_web" && !isAdmin(await loadAdminPrincipal(user.get("id"), transaction))) {
      await writePlatformAudit(
        { actorType: "user", actorUserUuid: user.get("uuid"), action: "admin.login_refused", targetType: "user", targetUuid: user.get("uuid"), ip: meta.ip },
        transaction
      );
      return { kind: "not_admin" as const };
    }
    const tempUntil = user.get("temp_password_expires_at") as Date | null;
    if (tempUntil && tempUntil <= now) return { kind: "temp_expired" as const };
    // An admin panel on the internet: the session waits for the code emailed now.
    if (input.client === "admin_web" && envs.ADMIN_SIGNIN_CODE) {
      const issued = await issueSigninCode(user, meta, transaction);
      return { kind: "code" as const, ...issued };
    }
    const { session, refreshToken } = await createSession(user.get("id"), input.client, input.device_name, meta, transaction, clientInfo);
    await writePlatformAudit(
      {
        actorType: "user",
        actorUserUuid: user.get("uuid"),
        action: input.client === "admin_web" ? "admin.login" : "user.login",
        targetType: "session",
        targetUuid: session.get("uuid"),
        ip: meta.ip,
        details: { client: input.client, ...(input.client_version ? { version: input.client_version } : {}) },
      },
      transaction
    );
    const full = await findOneUser({ where: { id: user.get("id") }, attributes: USER_ATTRIBUTES, include: [withLastOrganization], transaction });
    return { kind: "ok" as const, user: full, session, refreshToken };
  });
  if (outcome.kind === "suspended" || outcome.kind === "deleted" || outcome.kind === "desktop_access_required") {
    throw ACCOUNT_ERRORS[outcome.kind]();
  }
  if (outcome.kind === "not_admin") throw createError("This account has no admin access.", "ADMIN_ACCESS_REQUIRED", 403);
  if (outcome.kind === "temp_expired") {
    throw createError(
      "Your temporary password has expired. Ask your admin to send a new one, or reset your password.",
      "TEMP_PASSWORD_EXPIRED",
      403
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
      401
    );
  }
  return issuedSession(outcome.user, outcome.session, outcome.refreshToken, input.client);
};

const issuedSession = (user: any, session: any, refreshToken: string, client: SessionClient): IssuedSession => {
  const sessionUuid = session.get("uuid");
  const access = issueAccessToken({ userUuid: user.get("uuid"), sessionUuid }, client === "admin_web" ? "admin" : "member");
  return {
    access_token: access.token,
    token_type: "Bearer",
    expires_in: access.expiresIn,
    refresh_token: refreshToken,
    user: toUserDto(user),
    permit: permitFor(user, sessionUuid, client),
  };
};

// ------------------------------------------------------------------ admin sign-in code

/**
 * The second step of admin sign-in (ADMIN_SIGNIN_CODE): a 6-digit code emailed after the right
 * password. The browser holds a random challenge; the server keeps only hashes of both. A code
 * lives 10 minutes and allows 5 tries; a new code (at most once a minute, 3 times) starts the tries
 * again. Every failure is audited, and the email says where the attempt came from.
 */
export const SIGNIN_CODE = { ttlMin: 10, maxAttempts: 5, maxSends: 4, resendCooldownSec: 60 } as const;

const sixDigits = () => String(randomInt(0, 1_000_000)).padStart(6, "0");
const codeHash = (challenge: string, code: string) => sha256(`${challenge}:${code}`);
const sameHash = (a: string, b: string) => {
  const x = Buffer.from(a, "hex");
  const y = Buffer.from(b, "hex");
  return x.length === y.length && timingSafeEqual(x, y);
};
export const maskEmail = (email: string): string => {
  const at = email.lastIndexOf("@");
  if (at < 1) return "•••";
  return `${email.slice(0, 1)}•••${email.slice(at)}`;
};

const codeMail = (user: any, code: string, meta: RequestMeta): OutgoingMail => ({
  to: user.get("email"),
  subject: `${code} is your MobPilot admin sign-in code`,
  template: "sign-in-code",
  context: {
    title: "Your sign-in code",
    first_name: user.get("first_name"),
    message: "Enter this code in the MobPilot admin panel to finish signing in.",
    code,
    minutes: SIGNIN_CODE.ttlMin,
    requested_at: clock.now().toUTCString(),
    requested_from: meta.ip ?? "an unknown address",
  },
});

/** Inside the sign-in transaction: a new challenge and code for this admin. */
const issueSigninCode = async (user: any, meta: RequestMeta, transaction: Transaction) => {
  const challenge = randomToken();
  const code = sixDigits();
  const now = clock.now();
  await db.sequelize.query(
    `INSERT INTO sign_in_codes (user_id, client, challenge_hash, code_hash, attempts, sends, last_sent_at, expires_at, ip, created_at)
     VALUES (:userId, 'admin_web', :challengeHash, :codeHash, 0, 1, :now, :expiresAt, :ip, :now)`,
    {
      replacements: {
        userId: user.get("id"),
        challengeHash: sha256(challenge),
        codeHash: codeHash(challenge, code),
        now,
        expiresAt: new Date(now.getTime() + SIGNIN_CODE.ttlMin * 60_000),
        ip: meta.ip ? String(meta.ip).slice(0, 64) : null,
      },
      transaction,
    }
  );
  await writePlatformAudit(
    { actorType: "user", actorUserUuid: user.get("uuid"), action: "admin.login_code_sent", targetType: "user", targetUuid: user.get("uuid"), ip: meta.ip },
    transaction
  );
  return { challenge, mail: codeMail(user, code, meta), emailHint: maskEmail(user.get("email")) };
};

const lockChallenge = async (challenge: string, transaction: Transaction) => {
  const rows = (await db.sequelize.query(
    `SELECT id, user_id, code_hash, attempts, sends, last_sent_at, expires_at, used_at
       FROM sign_in_codes WHERE challenge_hash = :hash FOR UPDATE`,
    { replacements: { hash: sha256(challenge) }, type: QueryTypes.SELECT, transaction }
  )) as any[];
  const row = rows[0];
  const usable = row && !row.used_at && new Date(row.expires_at) > clock.now() && Number(row.attempts) < SIGNIN_CODE.maxAttempts;
  return usable ? row : null;
};

const codeExpired = () => createError("This code has expired. Sign in again to get a new one.", "CODE_EXPIRED", 400);

/** Checks the code; a right one opens the admin session, as a password-only sign-in would. */
export const verifySigninCode = async (input: { challenge: string; code: string }, meta: RequestMeta): Promise<IssuedSession> => {
  const now = clock.now();
  const outcome = await db.sequelize.transaction(async (transaction: Transaction) => {
    const row = await lockChallenge(input.challenge, transaction);
    if (!row) return { kind: "expired" as const };
    const user = await findOneUser({ where: { id: row.user_id, deleted_at: null }, attributes: USER_ATTRIBUTES, transaction });
    if (!sameHash(codeHash(input.challenge, input.code), row.code_hash)) {
      const attempts = Number(row.attempts) + 1;
      const dead = attempts >= SIGNIN_CODE.maxAttempts;
      await db.sequelize.query("UPDATE sign_in_codes SET attempts = :attempts, used_at = :usedAt WHERE id = :id", {
        replacements: { attempts, usedAt: dead ? now : null, id: row.id },
        transaction,
      });
      if (user) {
        await writePlatformAudit(
          { actorType: "anonymous", action: "admin.login_code_wrong", targetType: "user", targetUuid: user.get("uuid"), ip: meta.ip, details: { attempts } },
          transaction
        );
      }
      return dead ? { kind: "expired" as const } : { kind: "wrong" as const, left: SIGNIN_CODE.maxAttempts - attempts };
    }
    await db.sequelize.query("UPDATE sign_in_codes SET used_at = :now WHERE id = :id", { replacements: { now, id: row.id }, transaction });
    // The account may have changed in the minutes since the password step.
    if (!user || user.get("is_active") !== true) return { kind: "deleted" as const };
    if (user.get("is_suspended") === true) return { kind: "suspended" as const };
    if (!isAdmin(await loadAdminPrincipal(user.get("id"), transaction))) return { kind: "not_admin" as const };
    const tempUntil = user.get("temp_password_expires_at") as Date | null;
    if (tempUntil && tempUntil <= now) return { kind: "temp_expired" as const };
    const { session, refreshToken } = await createSession(user.get("id"), "admin_web", undefined, meta, transaction, {});
    await writePlatformAudit(
      {
        actorType: "user",
        actorUserUuid: user.get("uuid"),
        action: "admin.login",
        targetType: "session",
        targetUuid: session.get("uuid"),
        ip: meta.ip,
        details: { client: "admin_web", code: true },
      },
      transaction
    );
    const full = await findOneUser({ where: { id: user.get("id") }, attributes: USER_ATTRIBUTES, include: [withLastOrganization], transaction });
    return { kind: "ok" as const, user: full, session, refreshToken };
  });
  if (outcome.kind === "expired") throw codeExpired();
  if (outcome.kind === "wrong") {
    throw createError(
      `That code isn't right. ${outcome.left} ${outcome.left === 1 ? "try" : "tries"} left.`,
      "CODE_WRONG",
      400,
      { tries_left: outcome.left }
    );
  }
  if (outcome.kind === "suspended" || outcome.kind === "deleted") throw ACCOUNT_ERRORS[outcome.kind]();
  if (outcome.kind === "not_admin") throw createError("This account has no admin access.", "ADMIN_ACCESS_REQUIRED", 403);
  if (outcome.kind === "temp_expired") {
    throw createError("Your temporary password has expired. Reset your password.", "TEMP_PASSWORD_EXPIRED", 403);
  }
  return issuedSession(outcome.user, outcome.session, outcome.refreshToken, "admin_web");
};

/** A new code for the same challenge: at most once a minute and 3 times; the tries start again. */
export const resendSigninCode = async (challenge: string, meta: RequestMeta): Promise<{ expires_in: number }> => {
  const now = clock.now();
  const outcome = await db.sequelize.transaction(async (transaction: Transaction) => {
    const row = await lockChallenge(challenge, transaction);
    if (!row) return { kind: "expired" as const };
    const waitSec = Math.ceil((new Date(row.last_sent_at).getTime() + SIGNIN_CODE.resendCooldownSec * 1000 - now.getTime()) / 1000);
    if (waitSec > 0) return { kind: "wait" as const, waitSec };
    if (Number(row.sends) >= SIGNIN_CODE.maxSends) return { kind: "too_many" as const };
    const user = await findOneUser({ where: { id: row.user_id, deleted_at: null, is_active: true, is_suspended: false }, attributes: USER_ATTRIBUTES, transaction });
    if (!user) return { kind: "expired" as const };
    const code = sixDigits();
    await db.sequelize.query(
      `UPDATE sign_in_codes SET code_hash = :codeHash, attempts = 0, sends = sends + 1, last_sent_at = :now, expires_at = :expiresAt
        WHERE id = :id`,
      {
        replacements: { codeHash: codeHash(challenge, code), now, expiresAt: new Date(now.getTime() + SIGNIN_CODE.ttlMin * 60_000), id: row.id },
        transaction,
      }
    );
    await writePlatformAudit(
      { actorType: "user", actorUserUuid: user.get("uuid"), action: "admin.login_code_sent", targetType: "user", targetUuid: user.get("uuid"), ip: meta.ip, details: { resend: true } },
      transaction
    );
    return { kind: "sent" as const, mail: codeMail(user, code, meta) };
  });
  if (outcome.kind === "expired") throw codeExpired();
  if (outcome.kind === "too_many") throw createError("Too many codes for this sign-in. Sign in again.", "CODE_EXPIRED", 400);
  if (outcome.kind === "wait") {
    throw createError(`Wait ${outcome.waitSec} seconds before asking for a new code.`, "RATE_LIMITED", 429, { retry_after: outcome.waitSec });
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
  const access = issueAccessToken({ userUuid: result.userUuid, sessionUuid: result.sessionUuid }, client === "admin_web" ? "admin" : "member");
  let permit: string | null = null;
  if (client === "desktop") {
    const user = await findOneUser({ where: { id: result.userId }, attributes: USER_ATTRIBUTES });
    permit = user ? permitFor(user, result.sessionUuid, client) : null;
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
  meta: RequestMeta
): Promise<{ user: UserDto; permit: string | null }> => {
  const now = clock.now();
  const outcome = await db.sequelize.transaction(async (transaction: Transaction) => {
    const user = await findOneUser({
      where: { id: actor.id, deleted_at: null },
      attributes: USER_ATTRIBUTES,
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    if (!user) return { kind: "gone" as const };
    const check = await identityProvider.checkPassword(user.get("id"), input.current_password, now, meta.ip ?? "unknown", transaction);
    if (check.result !== "ok") {
      await writePlatformAudit(
        { actorType: "user", actorUserUuid: actor.uuid, action: "user.password_change_failed", targetType: "user", targetUuid: actor.uuid, ip: meta.ip },
        transaction
      );
      return { kind: check.result === "locked" ? ("locked" as const) : ("wrong" as const) };
    }
    const issues = checkPassword(input.new_password, user.get("email"));
    if (input.new_password === input.current_password) {
      issues.push({ field: "new_password", message: "Choose a password different from your current one" });
    }
    if (issues.length) return { kind: "invalid" as const, issues };

    await identityProvider.setPassword(user.get("id"), input.new_password, transaction);
    await identityProvider.clearLockout(user.get("id"), transaction);
    // A temporary password came by email, so choosing a new one also proves the inbox.
    await updateUser(
      {
        temp_password_expires_at: null,
        email_verified_at: user.get("email_verified_at") ?? now,
        is_verified: true,
        updated_at: now,
      },
      { where: { id: user.get("id") }, transaction }
    );
    const ended = await revokeSessions({ userId: user.get("id"), exceptSessionId: actor.sessionId }, "password_changed", transaction);
    await writePlatformAudit(
      {
        actorType: "user",
        actorUserUuid: actor.uuid,
        action: "user.password_changed",
        targetType: "user",
        targetUuid: actor.uuid,
        ip: meta.ip,
        details: { was_temporary: Boolean(user.get("temp_password_expires_at")), other_sessions_ended: ended },
      },
      transaction
    );
    const full = await findOneUser({ where: { id: user.get("id") }, attributes: USER_ATTRIBUTES, include: [withLastOrganization], transaction });
    return { kind: "ok" as const, user: full };
  });
  if (outcome.kind === "gone") throw createError("Sign in to continue.", "UNAUTHENTICATED", 401);
  if (outcome.kind === "wrong") throw createError("Your current password is incorrect.", "INVALID_CURRENT_PASSWORD", 400);
  if (outcome.kind === "locked") {
    throw createError(
      `Too many wrong passwords. Try again in ${AUTH.lockoutDurationMin} minutes.`,
      "INVALID_CURRENT_PASSWORD",
      400
    );
  }
  if (outcome.kind === "invalid") {
    throw createError("Check the highlighted fields.", "VALIDATION_FAILED", 400, { errors: outcome.issues });
  }
  deliver({
    to: outcome.user.get("email"),
    subject: "Your MobPilot password was changed",
    template: "password-changed",
    context: { first_name: outcome.user.get("first_name"), last_name: outcome.user.get("last_name") ?? "" },
  });
  return { user: toUserDto(outcome.user), permit: permitFor(outcome.user, actor.sessionUuid, actor.client) };
};

/** Ends the session that owns this refresh token. Unknown tokens are ignored: logout is idempotent. */
export const logoutByRefreshToken = async (presented: string, meta: RequestMeta): Promise<void> => {
  await db.sequelize.transaction(async (transaction: Transaction) => {
    const session = await findSessionByRefreshToken(presented, transaction);
    if (!session) return;
    await revokeSessions({ userId: session.get("user_id"), sessionId: session.get("id") }, "logout", transaction);
    const user = await findOneUser({ where: { id: session.get("user_id") }, attributes: ["uuid"], transaction });
    await writePlatformAudit(
      { actorType: "user", actorUserUuid: user?.get("uuid"), action: "session.logout", targetType: "session", targetUuid: session.get("uuid"), ip: meta.ip },
      transaction
    );
  });
};

/** "Sign out of all devices" (SOW 5.1). */
export const logoutAll = async (user: { id: string; uuid: string }, meta: RequestMeta): Promise<number> =>
  db.sequelize.transaction(async (transaction: Transaction) => {
    const count = await revokeSessions({ userId: user.id }, "logout_all", transaction);
    await writePlatformAudit(
      { actorType: "user", actorUserUuid: user.uuid, action: "session.logout_all", targetType: "user", targetUuid: user.uuid, ip: meta.ip, details: { sessions: count } },
      transaction
    );
    return count;
  });

/** The signed-in account, as the /user/self route returns it. */
export const getSelf = async (userId: string): Promise<UserDto> => {
  const user = await findOneUser({ where: { id: userId, deleted_at: null }, attributes: USER_ATTRIBUTES, include: [withLastOrganization] });
  if (!user) throw createError("Sign in to continue.", "UNAUTHENTICATED", 401);
  return toUserDto(user);
};

