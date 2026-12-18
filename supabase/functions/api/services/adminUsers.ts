import { advisoryXactLock, type Db, sql, tx } from "../lib/db.ts";
import { env } from "../lib/env.ts";
import { createError } from "../lib/http.ts";
import { randomToken } from "../lib/crypto.ts";
import type { RequestMeta } from "../lib/context.ts";
import { deliver, linkMail } from "../lib/mail.ts";
import * as identity from "./identity.ts";
import { REVOKE_REASONS, revokeSessions } from "./sessions.ts";
import { writeAudit } from "./audit.ts";
import { type InviteReason, queueInvite } from "./invites.ts";
import { grantMemberRole, normalizeEmail } from "./auth.ts";
import { roleRank } from "./adminAccess.ts";
import type { OrgRole } from "../lib/constants.ts";
import { currentMembership, insertMembership, insertOrganization, lockOrganization, type OrgRow } from "./orgStore.ts";

/**
 * The admin panel's people: add, edit, send a new temporary password, desktop access on/off,
 * sign out everywhere, disable/enable and delete.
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
  /** The person's organization and their role in it; null for MobPilot's own staff or before approval. */
  organization: { uuid: string; name: string; role: OrgRole; status: string } | null;
  /** The organization name they gave when asking for a free trial. */
  signup_org_name: string | null;
  created_at: string;
}

const iso = (value: unknown) => (value ? new Date(value as string).toISOString() : null);

// deno-lint-ignore no-explicit-any
type UserListRow = any;

/**
 * An invite still "queued" after this long was cut off (the worker sending it stopped at a limit):
 * it shows as not sent, so the admin sends it again.
 */
const STUCK_INVITE_MS = 10 * 60_000;
const inviteNotSent = (row: UserListRow) =>
  row.invite_status === "failed" ||
  (row.invite_status === "queued" && (!row.invited_at || Date.now() - new Date(row.invited_at).getTime() > STUCK_INVITE_MS));

/** One status per person, in this order (matches STATUS_SQL). */
const statusOf = (row: UserListRow): AdminUserStatus => {
  if (row.is_suspended || row.is_active === false) return "disabled";
  if (!row.desktop_access) {
    // Signed up on the website and never given access by an admin.
    if (!row.invited_by && !row.desktop_access_at) return row.email_verified_at ? "pending" : "unconfirmed";
    return "access_off";
  }
  if (inviteNotSent(row)) return "email_not_sent";
  // Waiting: the invite is on its way (no usable password yet) or the temporary one is not changed.
  if (row.temp_password_expires_at || row.invite_status === "queued") return "waiting";
  return "active";
};

// Constant SQL, never built from input: the status comes from the validated list above.
const DISABLED = "(u.is_suspended = true or u.is_active = false)";
const NEVER_APPROVED = "(u.invited_by is null and u.desktop_access_at is null)";
const NOT_SENT = `(coalesce(u.invite_status, '') = 'failed' or (coalesce(u.invite_status, '') = 'queued'
  and (u.invited_at is null or u.invited_at < now() - interval '${STUCK_INVITE_MS / 60_000} minutes')))`;
const STATUS_SQL: Record<AdminUserStatus, string> = {
  disabled: DISABLED,
  pending: `not ${DISABLED} and u.desktop_access = false and ${NEVER_APPROVED} and u.email_verified_at is not null`,
  unconfirmed: `not ${DISABLED} and u.desktop_access = false and ${NEVER_APPROVED} and u.email_verified_at is null`,
  access_off: `not ${DISABLED} and u.desktop_access = false and not ${NEVER_APPROVED}`,
  email_not_sent: `not ${DISABLED} and u.desktop_access = true and ${NOT_SENT}`,
  waiting: `not ${DISABLED} and u.desktop_access = true and not ${NOT_SENT}
    and (u.temp_password_expires_at is not null or u.invite_status = 'queued')`,
  active: `not ${DISABLED} and u.desktop_access = true and coalesce(u.invite_status, '') not in ('failed', 'queued')
    and u.temp_password_expires_at is null`,
};

const toDto = (row: UserListRow): AdminUserDto => {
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
    temp_password_expired: Boolean(tempUntil && tempUntil <= new Date()),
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
    organization: row.org_uuid ? { uuid: row.org_uuid, name: row.org_name, role: row.org_role, status: row.org_status } : null,
    signup_org_name: row.signup_org_name ?? null,
    created_at: iso(row.created_at)!,
  };
};

const selectUsers = (t: Db) => t`
  select u.id, u.uuid, u.auth_user_id, u.first_name, u.last_name, u.email, u.phone, u.team, u.job_title,
         u.desktop_access, u.is_active, u.is_suspended, u.temp_password_expires_at,
         u.invite_status, u.invited_at, u.invited_by, u.desktop_access_at, u.email_verified_at, u.created_at,
         u.signup_org_name,
         s.created_at as last_sign_in_at, s.last_seen_at, s.device_name, s.client_platform, s.client_version,
         coalesce(r.roles, '{}') as roles,
         om.org_uuid, om.org_name, om.org_role, om.org_status
    from users u
    left join lateral (
      select us.created_at, us.last_seen_at, us.device_name, us.client_platform, us.client_version
        from user_sessions us
       where us.user_id = u.id and us.client = 'desktop'
       order by us.last_seen_at desc
       limit 1
    ) s on true
    left join lateral (
      select array_agg(ro.key order by ro.key) as roles
        from user_roles ur
        join roles ro on ro.id = ur.role_id and ro.deleted_at is null and ro.is_active = true
       where ur.user_id = u.id and ur.deleted_at is null
    ) r on true
    left join lateral (
      select o.uuid as org_uuid, o.name as org_name, m.role as org_role, o.status as org_status
        from organization_members m
        join organizations o on o.id = m.organization_id and o.deleted_at is null
       where m.user_id = u.id and m.removed_at is null
       limit 1
    ) om on true`;

/** % and _ are wildcards in ILIKE; the search matches them as plain characters. */
const escapeLike = (value: string) => value.replace(/[\\%_]/g, (m) => `\\${m}`);

/**
 * People who are not deleted, newest first. Search matches the first or last name, the full
 * name, the email or the team, anywhere in the text, case ignored. `organization` is an
 * organization's uuid, or "none" for people in no organization.
 */
export const listUsers = async (query: { search?: string; status?: AdminUserStatus; organization?: string; page?: number; limit?: number }) => {
  const page = Math.max(1, query.page ?? 1);
  const limit = Math.min(100, Math.max(1, query.limit ?? 25));
  const search = (query.search ?? "").trim();
  const pattern = `%${escapeLike(search)}%`;
  const where = (t: Db) => {
    let clause = t`u.deleted_at is null`;
    if (search) {
      clause = t`${clause} and (u.first_name ilike ${pattern} or u.last_name ilike ${pattern} or u.email ilike ${pattern}
        or (u.first_name || ' ' || coalesce(u.last_name, '')) ilike ${pattern} or u.team ilike ${pattern})`;
    }
    if (query.status) clause = t`${clause} and (${t.unsafe(STATUS_SQL[query.status])})`;
    if (query.organization === "none") {
      clause = t`${clause} and not exists (select 1 from organization_members m where m.user_id = u.id and m.removed_at is null)`;
    } else if (query.organization) {
      clause = t`${clause} and exists (select 1 from organization_members m join organizations o on o.id = m.organization_id
        where m.user_id = u.id and m.removed_at is null and o.uuid = ${query.organization} and o.deleted_at is null)`;
    }
    return clause;
  };
  const rows = await sql`${selectUsers(sql)} where ${where(sql)} order by u.created_at desc, u.id desc limit ${limit} offset ${(page - 1) * limit}`;
  const [{ total }] = await sql`select count(*)::int as total from users u where ${where(sql)}`;
  return { users: rows.map(toDto), pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) } };
};

const loadRow = async (t: Db, uuid: string): Promise<UserListRow | null> => {
  const [row] = await t`${selectUsers(t)} where u.uuid = ${uuid} and u.deleted_at is null`;
  return row ?? null;
};

const notFound = () => createError("This person no longer exists. Refresh the list.", "USER_NOT_FOUND", 404);

/** One person with their recent desktop sessions (computer, version, last seen). */
export const getUser = async (uuid: string) => {
  const row = await loadRow(sql, uuid);
  if (!row) throw notFound();
  const sessions = await sql`
    select uuid, device_name, client_platform, client_version, created_at, last_seen_at, revoked_at, revoked_reason
      from user_sessions where user_id = ${row.id} and client = 'desktop'
     order by last_seen_at desc limit 10`;
  return {
    user: toDto(row),
    // deno-lint-ignore no-explicit-any
    sessions: sessions.map((s: any) => ({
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
export const lockTarget = async (actor: AdminActor, uuid: string, t: Db, options: { allowSelf?: boolean } = {}) => {
  // Lock first, then read, so two admins acting at once see each other's change.
  const [locked] = await t`select id from users where uuid = ${uuid} and deleted_at is null for update`;
  if (!locked) throw notFound();
  const row = await loadRow(t, uuid);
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
const assertNotLastSuperAdmin = async (row: UserListRow, t: Db) => {
  const roles: string[] = Array.isArray(row.roles) ? row.roles : [];
  if (!roles.includes("super_admin")) return;
  await advisoryXactLock(t, "super_admin_count");
  const [{ count }] = await t`
    select count(distinct u.id)::int as count
      from users u join user_roles ur on ur.user_id = u.id and ur.deleted_at is null
      join roles r on r.id = ur.role_id and r.key = 'super_admin' and r.deleted_at is null and r.is_active = true
     where u.deleted_at is null and u.is_active = true and u.is_suspended = false and u.id <> ${row.id}`;
  if (count === 0) throw createError("This is the last super admin. Make someone else a super admin first.", "LAST_SUPER_ADMIN", 409);
};

const audit = (actor: AdminActor, action: string, row: { uuid: string }, meta: RequestMeta, t: Db, details?: Record<string, unknown>) =>
  writeAudit({ actorType: actorType(actor), actorUserUuid: actor.uuid, action, targetType: "user", targetUuid: row.uuid, ip: meta.ip, details }, t);

const emailTaken = (uuid?: string) =>
  createError("Someone already uses this email. Open their account instead.", "EMAIL_TAKEN", 409, uuid ? { uuid } : null);

export interface UserDetailsInput {
  first_name: string;
  last_name?: string | null;
  email: string;
  phone?: string | null;
  team?: string | null;
  job_title?: string | null;
}

export interface AddUserInput extends UserDetailsInput {
  /** The organization the person joins; none for MobPilot's own staff. */
  organization_uuid?: string | null;
  organization_role?: OrgRole;
}

const memberAudit = (actor: AdminActor, action: string, org: { uuid: string }, person: { uuid: string }, meta: RequestMeta, t: Db, details?: Record<string, unknown>) =>
  writeAudit(
    {
      actorType: actorType(actor),
      actorUserUuid: actor.uuid,
      action,
      targetType: "user",
      targetUuid: person.uuid,
      organizationUuid: org.uuid,
      ip: meta.ip,
      details,
    },
    t,
  );

const blankToNull = (value: string | null | undefined) => (value && value.trim() ? value.trim() : null);

const activeUuidByEmail = async (t: Db, email: string, exceptId?: string): Promise<string | null> => {
  const [row] = await t`
    select uuid from users
     where email_normalized = ${normalizeEmail(email)} and deleted_at is null
       ${exceptId ? t`and id <> ${exceptId}` : t``}`;
  return row?.uuid ?? null;
};

/**
 * Adds a person with desktop access, in the organization when one is named, and sends their invite
 * (temporary password) after commit.
 */
export const addUser = async (actor: AdminActor, input: AddUserInput, meta: RequestMeta): Promise<AdminUserDto> => {
  const known = await activeUuidByEmail(sql, input.email);
  if (known) throw emailTaken(known);
  // Checked before the Auth account is made; checked again, locked, inside the transaction.
  if (input.organization_uuid) await tx((t) => lockOrganization(t, input.organization_uuid!));
  const uuid = await identity.withNewAuthAccount(input.email, (authUserId) =>
    tx(async (t) => {
      const now = new Date();
      const [user] = await t`
        update users set
          first_name = ${input.first_name.trim()},
          last_name = ${blankToNull(input.last_name)},
          email = ${input.email.trim()},
          email_normalized = ${normalizeEmail(input.email)},
          phone = ${blankToNull(input.phone)},
          team = ${blankToNull(input.team)},
          job_title = ${blankToNull(input.job_title)},
          desktop_access = true, desktop_access_at = ${now}, invited_by = ${actor.id},
          is_active = true, is_verified = false, is_suspended = false,
          created_at = ${now}, updated_at = ${now}
        where auth_user_id = ${authUserId}
        returning id, uuid`;
      if (!user) throw new Error("the new account has no profile");
      // An unguessable password until the invite replaces it, so the account never has a usable
      // or empty password in between.
      await identity.setPassword(t, user.id, randomToken());
      await grantMemberRole(t, user.id, actor.id);
      await audit(actor, "admin.user_created", user, meta, t);
      if (input.organization_uuid) {
        const org = await lockOrganization(t, input.organization_uuid);
        const role = input.organization_role ?? "member";
        await insertMembership(t, org, user.id, role, actor.id, now);
        await memberAudit(actor, "organization.member_added", org, user, meta, t, { role });
      }
      return user.uuid as string;
    })
  );
  if (!uuid) {
    // Supabase Auth already has this address: someone added at the same moment.
    throw emailTaken((await activeUuidByEmail(sql, input.email)) ?? undefined);
  }
  await queueInvite(uuid, "invite");
  return toDto(await loadRow(sql, uuid));
};

/**
 * Edits a person's details. A new email signs them out everywhere and, when they may use the
 * app, sends a new temporary password to the new address.
 */
export const editUser = async (actor: AdminActor, uuid: string, input: Partial<UserDetailsInput>, meta: RequestMeta) => {
  // Set once Supabase Auth has the new address, so a failed commit can put the old one back.
  let authEmailMoved: { authUserId: string; from: string } | null = null;
  let outcome: { invite: boolean };
  try {
    outcome = await tx(async (t) => {
      const row = await lockTarget(actor, uuid, t, { allowSelf: true });
      const sets: Array<[string, unknown]> = [];
      if (input.first_name !== undefined) sets.push(["first_name", input.first_name.trim()]);
      if (input.last_name !== undefined) sets.push(["last_name", blankToNull(input.last_name)]);
      if (input.phone !== undefined) sets.push(["phone", blankToNull(input.phone)]);
      if (input.team !== undefined) sets.push(["team", blankToNull(input.team)]);
      if (input.job_title !== undefined) sets.push(["job_title", blankToNull(input.job_title)]);
      let emailChanged = false;
      if (input.email !== undefined && normalizeEmail(input.email) !== normalizeEmail(row.email)) {
        if (row.uuid === actor.uuid) throw createError("Change your own email in My account.", "CANNOT_CHANGE_SELF", 403);
        const known = await activeUuidByEmail(t, input.email, row.id);
        if (known) throw emailTaken(known);
        sets.push(["email", input.email.trim()]);
        emailChanged = true;
      }
      if (!sets.length) return { invite: false };
      const changes: Record<string, unknown> = Object.fromEntries(sets);
      if (emailChanged) Object.assign(changes, { email_normalized: normalizeEmail(input.email!), email_verified_at: null, is_verified: false });
      changes.updated_at = new Date();
      await t`update users set ${t(changes)} where id = ${row.id}`;
      if (emailChanged) await revokeSessions(t, { userId: row.id }, "email_changed");
      await audit(actor, "admin.user_updated", row, meta, t, { fields: sets.map(([k]) => k) });
      // Last, just before the commit: Supabase Auth's copy of the address.
      if (emailChanged && row.auth_user_id) {
        if (!(await identity.changeAuthEmail(row.auth_user_id, input.email!))) throw emailTaken();
        authEmailMoved = { authUserId: row.auth_user_id, from: row.email };
      }
      const canSignIn = row.desktop_access && !row.is_suspended && row.is_active !== false;
      return { invite: emailChanged && canSignIn };
    });
  } catch (error) {
    const moved = authEmailMoved as { authUserId: string; from: string } | null;
    if (moved) await identity.changeAuthEmail(moved.authUserId, moved.from).catch(() => undefined);
    throw error;
  }
  if (outcome.invite) await queueInvite(uuid, "email_changed");
  return toDto(await loadRow(sql, uuid));
};

/** A fresh temporary password by email; the old password stops working and sessions end. */
export const sendNewPassword = async (actor: AdminActor, uuid: string, meta: RequestMeta) => {
  await tx(async (t) => {
    const row = await lockTarget(actor, uuid, t);
    if (row.is_suspended || row.is_active === false) throw createError("This account is disabled. Enable it first.", "ACCOUNT_DISABLED", 409);
    if (!row.desktop_access) throw createError("Turn on access to MobPilot first.", "DESKTOP_ACCESS_OFF", 409);
    await revokeSessions(t, { userId: row.id }, "password_reset_by_admin");
    await audit(actor, "admin.user_password_sent", row, meta, t);
  });
  await queueInvite(uuid, "new_password");
  return toDto(await loadRow(sql, uuid));
};

/** "You can now use MobPilot": the admin approved someone who signed up on the website. */
const approvedMail = (row: UserListRow) =>
  linkMail(row.email, "You can now use MobPilot", {
    title: "You're approved",
    firstName: row.first_name,
    message: "Your admin approved your MobPilot account. Download MobPilot, then sign in with your email and the password you chose.",
    buttonText: "Download MobPilot",
    buttonLink: env.DOWNLOAD_URL,
    note: "Forgot your password? Reset it from the sign-in screen.",
    illustration: "welcome",
  });

interface AccessOutcome {
  /** The temporary-password email to send after commit, if any. */
  reason: InviteReason | null;
  /** They signed up themselves and chose their own password: tell them they can sign in. */
  approved: boolean;
}

/**
 * Turns desktop access on or off inside the caller's transaction (the person locked by
 * lockTarget). Null when it is already so.
 */
const applyDesktopAccess = async (actor: AdminActor, row: UserListRow, enabled: boolean, meta: RequestMeta, t: Db): Promise<AccessOutcome | null> => {
  if (Boolean(row.desktop_access) === enabled) return null;
  const now = new Date();
  const firstApproval = enabled && !row.invited_by && !row.desktop_access_at;
  await t`
    update users set desktop_access = ${enabled},
           desktop_access_at = ${enabled && !row.desktop_access_at ? now : row.desktop_access_at},
           updated_at = ${now}
     where id = ${row.id}`;
  let reason: InviteReason | null = null;
  let approved = false;
  const active = !row.is_suspended && row.is_active !== false;
  if (enabled) {
    if (!row.email_verified_at || row.temp_password_expires_at) {
      await revokeSessions(t, { userId: row.id }, "access_granted_new_password");
      if (active) reason = row.invited_at ? "new_password" : "invite";
    } else if (firstApproval && active) {
      approved = true;
    }
  } else {
    await revokeSessions(t, { userId: row.id, client: "desktop" }, REVOKE_REASONS.desktopAccessOff);
    await t`update users set invite_status = null where id = ${row.id}`;
  }
  await audit(actor, enabled ? (firstApproval ? "admin.signup_approved" : "admin.desktop_access_on") : "admin.desktop_access_off", row, meta, t);
  return { reason, approved };
};

/**
 * Turns the person's access to the desktop app on or off. Turning it off ends their desktop
 * sessions at once (the app locks and says why). Turning it on sends a temporary password when
 * they never chose their own, or when they signed themselves up and never proved the email, so
 * nobody keeps an account they registered with a colleague's address.
 */
export const setDesktopAccess = async (actor: AdminActor, uuid: string, enabled: boolean, meta: RequestMeta) => {
  const outcome = await tx(async (t) => {
    const row = await lockTarget(actor, uuid, t);
    const access = await applyDesktopAccess(actor, row, enabled, meta, t);
    return access ? { ...access, row } : null;
  });
  if (outcome?.reason) await queueInvite(uuid, outcome.reason);
  if (outcome?.approved) deliver(approvedMail(outcome.row));
  return toDto(await loadRow(sql, uuid));
};

const longDate = (date: Date) => date.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** "Your MobPilot organization is ready": a trial request was approved and the person owns it. */
const organizationReadyMail = (row: UserListRow, org: OrgRow, temporaryPassword: boolean) =>
  linkMail(row.email, "Your MobPilot organization is ready", {
    title: "Your organization is ready",
    firstName: row.first_name,
    message: `${org.name} is set up on MobPilot${org.trial_ends_at ? `, with a free trial until ${longDate(new Date(org.trial_ends_at))}` : ""}. ` +
      "Sign in to the organization portal to add your team: each person gets an email with a temporary password and a link to download MobPilot. " +
      "Everything they test in the app shows in the portal.",
    buttonText: "Open the organization portal",
    buttonLink: `${env.PORTAL_URL}/`,
    note: temporaryPassword
      ? "Your temporary password is in a separate email. You'll choose your own the first time you sign in."
      : "Sign in with your email and the password you chose.",
    illustration: "welcome",
  });

export interface ApproveInput {
  /** A new organization the person will own (their free trial starts now). */
  organization_name?: string;
  /** Or an existing organization they join. */
  organization_uuid?: string;
  organization_role?: OrgRole;
}

/**
 * Approves someone who asked for a free trial on the website: creates their organization (they
 * own it, trial of 14 days) or adds them to an existing one, and turns on desktop access. Someone
 * already in an organization only gets access.
 */
export const approveSignup = async (actor: AdminActor, uuid: string, input: ApproveInput, meta: RequestMeta) => {
  const outcome = await tx(async (t) => {
    const row = await lockTarget(actor, uuid, t);
    if (row.is_suspended || row.is_active === false) throw createError("This account is disabled. Enable it first.", "ACCOUNT_DISABLED", 409);
    if (row.desktop_access) throw createError("This person can already use MobPilot.", "ALREADY_APPROVED", 409);
    let created: OrgRow | null = null;
    if (!(await currentMembership(t, row.id))) {
      if (input.organization_uuid) {
        const org = await lockOrganization(t, input.organization_uuid);
        const role = input.organization_role ?? "member";
        await insertMembership(t, org, row.id, role, actor.id);
        await memberAudit(actor, "organization.member_added", org, row, meta, t, { role });
      } else {
        const name = input.organization_name?.trim() || row.signup_org_name?.trim();
        if (!name) throw createError("Enter the organization's name.", "ORGANIZATION_NAME_REQUIRED", 400);
        created = await insertOrganization(t, name, actor.id);
        await writeAudit(
          {
            actorType: actorType(actor),
            actorUserUuid: actor.uuid,
            action: "organization.created",
            targetType: "organization",
            targetUuid: created.uuid,
            organizationUuid: created.uuid,
            ip: meta.ip,
            details: { name: created.name, from_signup: true },
          },
          t,
        );
        await insertMembership(t, created, row.id, "owner", actor.id);
        await memberAudit(actor, "organization.member_added", created, row, meta, t, { role: "owner" });
      }
    }
    const access = await applyDesktopAccess(actor, row, true, meta, t);
    return { reason: access?.reason ?? null, approved: access?.approved ?? false, created, row };
  });
  if (outcome.reason) await queueInvite(uuid, outcome.reason);
  if (outcome.created) deliver(organizationReadyMail(outcome.row, outcome.created, Boolean(outcome.reason)));
  else if (outcome.approved) deliver(approvedMail(outcome.row));
  return toDto(await loadRow(sql, uuid));
};

/** Ends every session of the person; they sign in again with their password. */
export const signOutEverywhere = async (actor: AdminActor, uuid: string, meta: RequestMeta) => {
  const ended = await tx(async (t) => {
    const row = await lockTarget(actor, uuid, t);
    const count = await revokeSessions(t, { userId: row.id }, "admin_signout");
    await audit(actor, "admin.user_signed_out", row, meta, t, { sessions: count });
    return count;
  });
  return { user: toDto(await loadRow(sql, uuid)), sessions_ended: ended };
};

/** Disables (suspends) or enables a person. Disabling ends every session at once. */
export const setDisabled = async (actor: AdminActor, uuid: string, disabled: boolean, meta: RequestMeta) => {
  await tx(async (t) => {
    const row = await lockTarget(actor, uuid, t);
    if (disabled) {
      await assertNotLastSuperAdmin(row, t);
      await t`update users set is_suspended = true, updated_at = ${new Date()} where id = ${row.id}`;
      await revokeSessions(t, { userId: row.id }, REVOKE_REASONS.accountSuspended);
    } else {
      await t`update users set is_suspended = false, is_active = true, updated_at = ${new Date()} where id = ${row.id}`;
    }
    await audit(actor, disabled ? "admin.user_disabled" : "admin.user_enabled", row, meta, t);
  });
  return toDto(await loadRow(sql, uuid));
};

/**
 * Deletes a person: hidden from the list, every session ends, history (audit rows, sessions)
 * stays. Their Supabase Auth account goes, so the address can be added again later.
 */
export const deleteUser = async (actor: AdminActor, uuid: string, meta: RequestMeta) => {
  await tx(async (t) => {
    const row = await lockTarget(actor, uuid, t);
    await assertNotLastSuperAdmin(row, t);
    const now = new Date();
    await t`update users set deleted_at = ${now}, is_active = false, desktop_access = false, updated_at = ${now} where id = ${row.id}`;
    await revokeSessions(t, { userId: row.id }, REVOKE_REASONS.accountDeleted);
    await identity.deleteAuthAccount(t, row.auth_user_id);
    await audit(actor, "admin.user_deleted", row, meta, t);
  });
  return { deleted: true };
};

/** The signed-in admin, for the panel's header and My account. */
export const getAdminSelf = async (actor: AdminActor & { permissions?: Set<string> }) => {
  const row = await loadRow(sql, actor.uuid);
  if (!row) throw createError("Sign in to continue.", "UNAUTHENTICATED", 401);
  return {
    user: toDto(row),
    must_change_password: Boolean(row.temp_password_expires_at),
    is_super_admin: Boolean(actor.is_super_admin),
    permissions: [...(actor.permissions ?? [])].sort(),
  };
};
