import { Op, QueryTypes, Transaction } from "sequelize";
import { db } from "../models";
import { createError, escapeSQLWildcards } from "../helpers/common";
import { randomToken } from "../helpers/crypto";
import { findOneUser, createUser, updateUser } from "../repositories/UserRepository";
import { createUserRole } from "../repositories/UserRoleRepository";
import { findOneRole } from "../repositories/RoleRepository";
import { identityProvider } from "./identityProvider";
import { revokeSessions, RequestMeta, REVOKE_REASONS } from "./sessionService";
import { writePlatformAudit } from "./auditService";
import { InviteReason, queueInvite } from "./inviteService";
import { deliver, linkMail, normalizeEmail } from "./authService";
import { roleRank } from "./adminAccessService";
import { clock } from "../utils/clock";
import { advisoryXactLock } from "../utils/dbLocks";
import envs from "../utils/envConfig";

/**
 * The admin panel's people: add, edit, send a new temporary password, desktop access on/off,
 * sign out everywhere, disable/enable and delete (docs/OFFICE_SERVER.md).
 *
 * - URLs carry the uuid; the numeric id never leaves the server.
 * - Nobody acts on their own account here (that is My account), only a super admin acts on an
 *   admin, and the last super admin can never be disabled or deleted.
 * - Every change writes an audit row. A mail goes out only after the change has committed.
 */

// pending: signed up themselves and confirmed the email, waiting for the admin's approval;
// unconfirmed: signed up themselves, email not confirmed yet.
export const USER_STATUSES = ["active", "waiting", "email_not_sent", "pending", "unconfirmed", "access_off", "disabled"] as const;
export type AdminUserStatus = (typeof USER_STATUSES)[number];

export interface AdminActor {
  id: string;
  uuid: string;
  roles: string[];
  is_super_admin?: boolean;
}

export interface AdminUserDto {
  uuid: string;
  first_name: string;
  last_name: string | null;
  name: string;
  email: string;
  phone: string | null;
  team: string | null;
  job_title: string | null;
  status: AdminUserStatus;
  temp_password_expired: boolean;
  desktop_access: boolean;
  email_verified: boolean;
  roles: string[];
  is_admin: boolean;
  invite_status: string | null;
  invited_at: string | null;
  last_sign_in_at: string | null;
  last_seen_at: string | null;
  device_name: string | null;
  client_platform: string | null;
  client_version: string | null;
  created_at: string;
}

const iso = (value: unknown) => (value ? new Date(value as string).toISOString() : null);

/** One status per person, in this order (matches STATUS_SQL). */
const statusOf = (row: any): AdminUserStatus => {
  if (row.is_suspended || row.is_active === false) return "disabled";
  if (!row.desktop_access) {
    // Signed up on the website and never given access by an admin.
    if (!row.invited_by && !row.desktop_access_at) return row.email_verified_at ? "pending" : "unconfirmed";
    return "access_off";
  }
  if (row.invite_status === "failed") return "email_not_sent";
  // Waiting: the invite is on its way (no usable password yet) or the temporary one is not changed.
  if (row.temp_password_expires_at || row.invite_status === "queued") return "waiting";
  return "active";
};

const DISABLED = "(u.is_suspended = true OR u.is_active = false)";
const NEVER_APPROVED = "(u.invited_by IS NULL AND u.desktop_access_at IS NULL)";
const STATUS_SQL: Record<AdminUserStatus, string> = {
  disabled: DISABLED,
  pending: `NOT ${DISABLED} AND u.desktop_access = false AND ${NEVER_APPROVED} AND u.email_verified_at IS NOT NULL`,
  unconfirmed: `NOT ${DISABLED} AND u.desktop_access = false AND ${NEVER_APPROVED} AND u.email_verified_at IS NULL`,
  access_off: `NOT ${DISABLED} AND u.desktop_access = false AND NOT ${NEVER_APPROVED}`,
  email_not_sent: `NOT ${DISABLED} AND u.desktop_access = true AND u.invite_status = 'failed'`,
  waiting: `NOT ${DISABLED} AND u.desktop_access = true AND COALESCE(u.invite_status, '') <> 'failed'
    AND (u.temp_password_expires_at IS NOT NULL OR u.invite_status = 'queued')`,
  active: `NOT ${DISABLED} AND u.desktop_access = true AND COALESCE(u.invite_status, '') NOT IN ('failed', 'queued')
    AND u.temp_password_expires_at IS NULL`,
};

const toDto = (row: any): AdminUserDto => {
  const roles: string[] = Array.isArray(row.roles) ? row.roles.filter(Boolean) : [];
  const tempUntil = row.temp_password_expires_at ? new Date(row.temp_password_expires_at) : null;
  return {
    uuid: row.uuid,
    first_name: row.first_name,
    last_name: row.last_name ?? null,
    name: [row.first_name, row.last_name].filter(Boolean).join(" "),
    email: row.email,
    phone: row.phone ?? null,
    team: row.team ?? null,
    job_title: row.job_title ?? null,
    status: statusOf(row),
    temp_password_expired: Boolean(tempUntil && tempUntil <= clock.now()),
    desktop_access: Boolean(row.desktop_access),
    email_verified: Boolean(row.email_verified_at),
    roles,
    is_admin: roleRank(roles) > 0,
    invite_status: row.invite_status ?? null,
    invited_at: iso(row.invited_at),
    last_sign_in_at: iso(row.last_sign_in_at),
    last_seen_at: iso(row.last_seen_at),
    device_name: row.device_name ?? null,
    client_platform: row.client_platform ?? null,
    client_version: row.client_version ?? null,
    created_at: iso(row.created_at)!,
  };
};

const SELECT_USERS = `
  SELECT u.id, u.uuid, u.first_name, u.last_name, u.email, u.phone, u.team, u.job_title,
         u.desktop_access, u.is_active, u.is_suspended, u.temp_password_expires_at,
         u.invite_status, u.invited_at, u.invited_by, u.desktop_access_at, u.email_verified_at, u.created_at,
         s.created_at AS last_sign_in_at, s.last_seen_at, s.device_name, s.client_platform, s.client_version,
         COALESCE(r.roles, '{}') AS roles
    FROM users u
    LEFT JOIN LATERAL (
      SELECT us.created_at, us.last_seen_at, us.device_name, us.client_platform, us.client_version
        FROM user_sessions us
       WHERE us.user_id = u.id AND us.client = 'desktop'
       ORDER BY us.last_seen_at DESC
       LIMIT 1
    ) s ON true
    LEFT JOIN LATERAL (
      SELECT array_agg(ro.key ORDER BY ro.key) AS roles
        FROM user_roles ur
        JOIN roles ro ON ro.id = ur.role_id AND ro.deleted_at IS NULL AND ro.is_active = true
       WHERE ur.user_id = u.id AND ur.deleted_at IS NULL
    ) r ON true`;

/**
 * People who are not deleted, newest first. Search matches the first or last name, the full
 * name, the email or the team, anywhere in the text, case ignored.
 */
export const listUsers = async (query: { search?: string; status?: AdminUserStatus; page?: number; limit?: number }) => {
  const page = Math.max(1, query.page ?? 1);
  const limit = Math.min(100, Math.max(1, query.limit ?? 25));
  const search = (query.search ?? "").trim();
  const where = ["u.deleted_at IS NULL"];
  const replacements: Record<string, unknown> = { limit, offset: (page - 1) * limit };
  if (search) {
    replacements.search = `%${escapeSQLWildcards(search)}%`;
    where.push(`(u.first_name ILIKE :search OR u.last_name ILIKE :search OR u.email ILIKE :search
      OR (u.first_name || ' ' || COALESCE(u.last_name, '')) ILIKE :search OR u.team ILIKE :search)`);
  }
  if (query.status) where.push(`(${STATUS_SQL[query.status]})`);
  const rows = (await db.sequelize.query(
    `${SELECT_USERS} WHERE ${where.join(" AND ")} ORDER BY u.created_at DESC, u.id DESC LIMIT :limit OFFSET :offset`,
    { replacements, type: QueryTypes.SELECT }
  )) as any[];
  const [{ total }] = (await db.sequelize.query(`SELECT COUNT(*)::int AS total FROM users u WHERE ${where.join(" AND ")}`, {
    replacements,
    type: QueryTypes.SELECT,
  })) as Array<{ total: number }>;
  return { users: rows.map(toDto), pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) } };
};

const loadRow = async (uuid: string, transaction?: Transaction) => {
  const rows = (await db.sequelize.query(`${SELECT_USERS} WHERE u.uuid = :uuid AND u.deleted_at IS NULL`, {
    replacements: { uuid },
    type: QueryTypes.SELECT,
    transaction,
  })) as any[];
  return rows[0] ?? null;
};

const notFound = () => createError("This person no longer exists. Refresh the list.", "USER_NOT_FOUND", 404);

/** One person with their recent desktop sessions (computer, version, last seen). */
export const getUser = async (uuid: string) => {
  const row = await loadRow(uuid);
  if (!row) throw notFound();
  const sessions = (await db.sequelize.query(
    `SELECT uuid, device_name, client_platform, client_version, created_at, last_seen_at, revoked_at, revoked_reason
       FROM user_sessions WHERE user_id = :id AND client = 'desktop'
      ORDER BY last_seen_at DESC LIMIT 10`,
    { replacements: { id: row.id }, type: QueryTypes.SELECT }
  )) as any[];
  return {
    user: toDto(row),
    sessions: sessions.map((s) => ({
      uuid: s.uuid,
      device_name: s.device_name,
      client_platform: s.client_platform,
      client_version: s.client_version,
      signed_in_at: iso(s.created_at),
      last_seen_at: iso(s.last_seen_at),
      ended_at: iso(s.revoked_at),
      ended_reason: s.revoked_reason,
    })),
  };
};

const actorType = (actor: AdminActor) => (actor.is_super_admin ? ("super_admin" as const) : ("user" as const));

/** Loads the target under a row lock and applies the guards (not yourself unless allowed, rank). */
const lockTarget = async (actor: AdminActor, uuid: string, transaction: Transaction, options: { allowSelf?: boolean } = {}) => {
  // Lock first, then read, so two admins acting at once see each other's change.
  const locked = await findOneUser({ where: { uuid, deleted_at: null }, attributes: ["id"], lock: transaction.LOCK.UPDATE, transaction });
  if (!locked) throw notFound();
  const row = await loadRow(uuid, transaction);
  if (!row) throw notFound();
  if (!options.allowSelf && row.uuid === actor.uuid) {
    throw createError("Change your own account in My account.", "CANNOT_CHANGE_SELF", 403);
  }
  const targetRank = roleRank(Array.isArray(row.roles) ? row.roles : []);
  if (targetRank > 0 && !actor.is_super_admin) {
    throw createError("Only a super admin can change an admin.", "FORBIDDEN", 403);
  }
  return row;
};

/**
 * Never leave the server without an active super admin. One lock for every such change, so two
 * super admins disabling each other at the same moment cannot both succeed: the second one waits,
 * then counts with the first change committed.
 */
const assertNotLastSuperAdmin = async (row: any, transaction: Transaction) => {
  const roles: string[] = Array.isArray(row.roles) ? row.roles : [];
  if (!roles.includes("super_admin")) return;
  await advisoryXactLock("super_admin_count", transaction);
  const [{ count }] = (await db.sequelize.query(
    `SELECT COUNT(DISTINCT u.id)::int AS count
       FROM users u JOIN user_roles ur ON ur.user_id = u.id AND ur.deleted_at IS NULL
       JOIN roles r ON r.id = ur.role_id AND r.key = 'super_admin' AND r.deleted_at IS NULL AND r.is_active = true
      WHERE u.deleted_at IS NULL AND u.is_active = true AND u.is_suspended = false AND u.id <> :id`,
    { replacements: { id: row.id }, type: QueryTypes.SELECT, transaction }
  )) as Array<{ count: number }>;
  if (count === 0) throw createError("This is the last super admin. Make someone else a super admin first.", "LAST_SUPER_ADMIN", 409);
};

const audit = (actor: AdminActor, action: string, row: any, meta: RequestMeta, transaction: Transaction, details?: Record<string, unknown>) =>
  writePlatformAudit(
    { actorType: actorType(actor), actorUserUuid: actor.uuid, action, targetType: "user", targetUuid: row.uuid, ip: meta.ip, details },
    transaction
  );

const emailTaken = (uuid: string) =>
  createError("Someone already uses this email. Open their account instead.", "EMAIL_TAKEN", 409, { uuid });

export interface UserDetailsInput {
  first_name: string;
  last_name?: string | null;
  email: string;
  phone?: string | null;
  team?: string | null;
  job_title?: string | null;
}

const blankToNull = (value: string | null | undefined) => (value && value.trim() ? value.trim() : null);

/** Adds a person with desktop access and queues their invite (temporary password) after commit. */
export const addUser = async (actor: AdminActor, input: UserDetailsInput, meta: RequestMeta): Promise<AdminUserDto> => {
  const uuid = await db.sequelize.transaction(async (transaction: Transaction) => {
    const normalized = normalizeEmail(input.email);
    const existing = await findOneUser({
      where: { email_normalized: normalized, deleted_at: null },
      attributes: ["uuid"],
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    if (existing) throw emailTaken(existing.get("uuid"));
    const now = clock.now();
    const user = await createUser(
      {
        first_name: input.first_name.trim(),
        last_name: blankToNull(input.last_name),
        email: input.email.trim(),
        email_normalized: normalized,
        password: "!", // replaced below; the invite job sets the temporary password
        phone: blankToNull(input.phone),
        team: blankToNull(input.team),
        job_title: blankToNull(input.job_title),
        desktop_access: true,
        desktop_access_at: now,
        invited_by: actor.id,
        is_active: true,
        is_verified: false,
        is_suspended: false,
        created_at: now,
        updated_at: now,
      },
      { transaction }
    );
    // An unguessable password until the invite job replaces it, so the account never has a
    // usable or empty password in between.
    await identityProvider.setPassword(user.get("id"), randomToken(), transaction);
    const memberRole = await findOneRole({ where: { key: "user", deleted_at: null }, attributes: ["id"], transaction });
    if (memberRole) await createUserRole({ user_id: user.get("id"), role_id: memberRole.get("id") }, { transaction });
    await audit(actor, "admin.user_created", { uuid: user.get("uuid") }, meta, transaction);
    return user.get("uuid") as string;
  });
  await queueInvite(uuid, "invite");
  return toDto(await loadRow(uuid));
};

/**
 * Edits a person's details. A new email signs them out everywhere and, when they may use the
 * app, sends a new temporary password to the new address.
 */
export const editUser = async (actor: AdminActor, uuid: string, input: Partial<UserDetailsInput>, meta: RequestMeta) => {
  const outcome = await db.sequelize.transaction(async (transaction: Transaction) => {
    const row = await lockTarget(actor, uuid, transaction, { allowSelf: true });
    const changes: Record<string, unknown> = {};
    if (input.first_name !== undefined) changes.first_name = input.first_name.trim();
    if (input.last_name !== undefined) changes.last_name = blankToNull(input.last_name);
    if (input.phone !== undefined) changes.phone = blankToNull(input.phone);
    if (input.team !== undefined) changes.team = blankToNull(input.team);
    if (input.job_title !== undefined) changes.job_title = blankToNull(input.job_title);
    let emailChanged = false;
    if (input.email !== undefined && normalizeEmail(input.email) !== normalizeEmail(row.email)) {
      if (row.uuid === actor.uuid) throw createError("Change your own email in My account.", "CANNOT_CHANGE_SELF", 403);
      const normalized = normalizeEmail(input.email);
      const existing = await findOneUser({
        where: { email_normalized: normalized, deleted_at: null, id: { [Op.ne]: row.id } },
        attributes: ["uuid"],
        transaction,
      });
      if (existing) throw emailTaken(existing.get("uuid"));
      Object.assign(changes, { email: input.email.trim(), email_normalized: normalized, email_verified_at: null, is_verified: false });
      emailChanged = true;
    }
    const fields = Object.keys(changes).filter((k) => k !== "email_normalized" && k !== "email_verified_at" && k !== "is_verified");
    if (!fields.length) return { row, emailChanged: false, invite: false };
    await updateUser({ ...changes, updated_at: clock.now() }, { where: { id: row.id }, transaction });
    if (emailChanged) await revokeSessions({ userId: row.id }, "email_changed", transaction);
    await audit(actor, "admin.user_updated", row, meta, transaction, { fields });
    const canSignIn = row.desktop_access && !row.is_suspended && row.is_active !== false;
    return { row, emailChanged, invite: emailChanged && canSignIn };
  });
  if (outcome.invite) await queueInvite(uuid, "email_changed");
  return toDto(await loadRow(uuid));
};

/** A fresh temporary password by email; the old password stops working and sessions end. */
export const sendNewPassword = async (actor: AdminActor, uuid: string, meta: RequestMeta) => {
  await db.sequelize.transaction(async (transaction: Transaction) => {
    const row = await lockTarget(actor, uuid, transaction);
    if (row.is_suspended || row.is_active === false) {
      throw createError("This account is disabled. Enable it first.", "ACCOUNT_DISABLED", 409);
    }
    if (!row.desktop_access) throw createError("Turn on access to MobPilot first.", "DESKTOP_ACCESS_OFF", 409);
    await revokeSessions({ userId: row.id }, "password_reset_by_admin", transaction);
    await audit(actor, "admin.user_password_sent", row, meta, transaction);
  });
  await queueInvite(uuid, "new_password");
  return toDto(await loadRow(uuid));
};

/**
 * Turns the person's access to the desktop app on or off. Turning it off ends their desktop
 * sessions at once (the app locks and says why). Turning it on sends a temporary password when
 * they never chose their own, or when they signed themselves up and never proved the email, so
 * nobody keeps an account they registered with a colleague's address.
 */
export const setDesktopAccess = async (actor: AdminActor, uuid: string, enabled: boolean, meta: RequestMeta) => {
  const outcome = await db.sequelize.transaction(async (transaction: Transaction) => {
    const row = await lockTarget(actor, uuid, transaction);
    if (Boolean(row.desktop_access) === enabled) return null;
    const now = clock.now();
    const firstApproval = enabled && !row.invited_by && !row.desktop_access_at;
    await updateUser(
      { desktop_access: enabled, ...(enabled && !row.desktop_access_at ? { desktop_access_at: now } : {}), updated_at: now },
      { where: { id: row.id }, transaction }
    );
    let reason: InviteReason | null = null;
    let approved = false;
    const active = !row.is_suspended && row.is_active !== false;
    if (enabled) {
      if (!row.email_verified_at || row.temp_password_expires_at) {
        await revokeSessions({ userId: row.id }, "access_granted_new_password", transaction);
        if (active) reason = row.invited_at ? "new_password" : "invite";
      } else if (firstApproval && active) {
        // They signed up themselves and chose their own password: tell them they can sign in.
        approved = true;
      }
    } else {
      await revokeSessions({ userId: row.id, client: "desktop" }, REVOKE_REASONS.desktopAccessOff, transaction);
      await updateUser({ invite_status: null }, { where: { id: row.id }, transaction });
    }
    await audit(actor, enabled ? (firstApproval ? "admin.signup_approved" : "admin.desktop_access_on") : "admin.desktop_access_off", row, meta, transaction);
    return { reason, approved, row };
  });
  if (outcome?.reason) await queueInvite(uuid, outcome.reason);
  if (outcome?.approved) deliver(approvedMail(outcome.row));
  return toDto(await loadRow(uuid));
};

/** "You can now use MobPilot": the admin approved someone who signed up on the website. */
const approvedMail = (row: any) =>
  linkMail(row.email, "You can now use MobPilot", {
    title: "You're approved",
    firstName: row.first_name,
    message: "Your admin approved your MobPilot account. Download MobPilot, then sign in with your email and the password you chose.",
    buttonText: "Download MobPilot",
    buttonLink: envs.DOWNLOAD_URL || `${envs.PUBLIC_WEB_URL}/download`,
    note: "Forgot your password? Reset it from the sign-in screen.",
    illustration: "welcome",
  });

/** Ends every session of the person; they sign in again with their password. */
export const signOutEverywhere = async (actor: AdminActor, uuid: string, meta: RequestMeta) => {
  const ended = await db.sequelize.transaction(async (transaction: Transaction) => {
    const row = await lockTarget(actor, uuid, transaction);
    const count = await revokeSessions({ userId: row.id }, "admin_signout", transaction);
    await audit(actor, "admin.user_signed_out", row, meta, transaction, { sessions: count });
    return count;
  });
  return { user: toDto(await loadRow(uuid)), sessions_ended: ended };
};

/** Disables (suspends) or enables a person. Disabling ends every session at once. */
export const setDisabled = async (actor: AdminActor, uuid: string, disabled: boolean, meta: RequestMeta) => {
  await db.sequelize.transaction(async (transaction: Transaction) => {
    const row = await lockTarget(actor, uuid, transaction);
    if (disabled) {
      await assertNotLastSuperAdmin(row, transaction);
      await updateUser({ is_suspended: true, updated_at: clock.now() }, { where: { id: row.id }, transaction });
      await revokeSessions({ userId: row.id }, REVOKE_REASONS.accountSuspended, transaction);
    } else {
      await updateUser({ is_suspended: false, is_active: true, updated_at: clock.now() }, { where: { id: row.id }, transaction });
    }
    await audit(actor, disabled ? "admin.user_disabled" : "admin.user_enabled", row, meta, transaction);
  });
  return toDto(await loadRow(uuid));
};

/**
 * Deletes a person: hidden from the list, every session ends, history (audit rows, sessions)
 * stays. The address can be added again later. Refused while they own an active organization.
 */
export const deleteUser = async (actor: AdminActor, uuid: string, meta: RequestMeta) => {
  await db.sequelize.transaction(async (transaction: Transaction) => {
    const row = await lockTarget(actor, uuid, transaction);
    await assertNotLastSuperAdmin(row, transaction);
    const owned = await db.Membership.count({
      where: { user_id: row.id, role: "owner", status: "active" },
      include: [{ model: db.Organization, as: "organization", required: true, where: { status: { [Op.ne]: "deleted" } } }],
      transaction,
    });
    if (owned > 0) {
      throw createError("This person owns an organization. Transfer it first.", "OWNS_ORGANIZATION", 409);
    }
    const now = clock.now();
    await updateUser({ deleted_at: now, is_active: false, desktop_access: false, updated_at: now }, { where: { id: row.id }, transaction });
    await revokeSessions({ userId: row.id }, REVOKE_REASONS.accountDeleted, transaction);
    await audit(actor, "admin.user_deleted", row, meta, transaction);
  });
  return { deleted: true };
};

/** The signed-in admin, for the panel's header and My account. */
export const getAdminSelf = async (actor: AdminActor & { permissions?: Set<string> }) => {
  const row = await loadRow(actor.uuid);
  if (!row) throw createError("Sign in to continue.", "UNAUTHENTICATED", 401);
  return {
    user: toDto(row),
    must_change_password: Boolean(row.temp_password_expires_at),
    is_super_admin: Boolean(actor.is_super_admin),
    permissions: [...(actor.permissions ?? [])].sort(),
  };
};
