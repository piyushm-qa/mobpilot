import { type Db, sql, tx } from "../lib/db.ts";
import { createError } from "../lib/http.ts";
import type { RequestMeta } from "../lib/context.ts";
import type { OrgRole, OrgStatus } from "../lib/constants.ts";
import { writeAudit } from "./audit.ts";
import { REVOKE_REASONS, revokeSessions } from "./sessions.ts";
import { trialDaysLeft } from "./orgAccess.ts";
import { roleRank } from "./adminAccess.ts";
import { type AdminActor, lockTarget } from "./adminUsers.ts";
import {
  alreadyInOrganization,
  assertNameFree,
  currentMembership,
  endMembership,
  insertMembership,
  insertOrganization,
  lockOrganization,
  orgNotFound,
  type OrgRow,
} from "./orgStore.ts";

/**
 * The admin panel's organizations: list, create, rename, trial and status, and their people.
 *
 * - A suspended organization's members can't use the desktop app (it signs out and says to ask
 *   the admin) or the organization portal; their synced projects stay.
 * - Every change writes an audit row carrying the organization's uuid.
 */

export interface OrganizationDto {
  uuid: string;
  name: string;
  slug: string;
  status: OrgStatus;
  status_reason: string | null;
  status_changed_at: string;
  trial_ends_at: string | null;
  trial_days_left: number | null;
  owner: { uuid: string; name: string; email: string } | null;
  users: number;
  projects: number;
  file_bytes: number;
  created_at: string;
}

const iso = (value: unknown) => (value ? new Date(value as string).toISOString() : null);

// deno-lint-ignore no-explicit-any
type OrgListRow = any;

const toDto = (row: OrgListRow): OrganizationDto => ({
  uuid: row.uuid,
  name: row.name,
  slug: row.slug,
  status: row.status,
  status_reason: row.status_reason ?? null,
  status_changed_at: iso(row.status_changed_at)!,
  trial_ends_at: iso(row.trial_ends_at),
  trial_days_left: trialDaysLeft(row.status, row.trial_ends_at),
  owner: row.owner_uuid
    ? { uuid: row.owner_uuid, name: [row.owner_first_name, row.owner_last_name].filter(Boolean).join(" "), email: row.owner_email }
    : null,
  users: Number(row.users ?? 0),
  projects: Number(row.projects ?? 0),
  file_bytes: Number(row.file_bytes ?? 0),
  created_at: iso(row.created_at)!,
});

const selectOrganizations = (t: Db) => t`
  select o.id, o.uuid, o.name, o.slug, o.status, o.status_reason, o.status_changed_at, o.trial_ends_at, o.created_at,
         ow.uuid as owner_uuid, ow.first_name as owner_first_name, ow.last_name as owner_last_name, ow.email as owner_email,
         (select count(*)::int from organization_members m join users u on u.id = m.user_id and u.deleted_at is null
           where m.organization_id = o.id and m.removed_at is null) as users,
         (select count(*)::int from projects p where p.organization_id = o.id and p.deleted_at is null) as projects,
         (select coalesce(sum(f.size_bytes), 0)::bigint from project_files f
           where f.organization_id = o.id and f.status = 'uploaded' and f.deleted_at is null) as file_bytes
    from organizations o
    left join organization_members om on om.organization_id = o.id and om.role = 'owner' and om.removed_at is null
    left join users ow on ow.id = om.user_id and ow.deleted_at is null`;

/** % and _ are wildcards in ILIKE; the search matches them as plain characters. */
const escapeLike = (value: string) => value.replace(/[\\%_]/g, (m) => `\\${m}`);

/** Organizations, newest first. Search matches the name or the owner's name or email. */
export const listOrganizations = async (query: { search?: string; status?: OrgStatus; page?: number; limit?: number }) => {
  const page = Math.max(1, query.page ?? 1);
  const limit = Math.min(100, Math.max(1, query.limit ?? 25));
  const search = (query.search ?? "").trim();
  const pattern = `%${escapeLike(search)}%`;
  const where = (t: Db) => {
    let clause = t`o.deleted_at is null`;
    if (search) {
      clause = t`${clause} and (o.name ilike ${pattern} or ow.email ilike ${pattern}
        or (ow.first_name || ' ' || coalesce(ow.last_name, '')) ilike ${pattern})`;
    }
    if (query.status) clause = t`${clause} and o.status = ${query.status}`;
    return clause;
  };
  const rows = await sql`${selectOrganizations(sql)} where ${where(sql)} order by o.created_at desc, o.id desc limit ${limit} offset ${(page - 1) * limit}`;
  const [{ total }] = await sql`
    select count(*)::int as total from organizations o
      left join organization_members om on om.organization_id = o.id and om.role = 'owner' and om.removed_at is null
      left join users ow on ow.id = om.user_id and ow.deleted_at is null
     where ${where(sql)}`;
  return { organizations: rows.map(toDto), pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) } };
};

const loadOrganization = async (t: Db, uuid: string): Promise<OrganizationDto> => {
  const [row] = await t`${selectOrganizations(t)} where o.uuid = ${uuid} and o.deleted_at is null`;
  if (!row) throw orgNotFound();
  return toDto(row);
};

export const getOrganization = (uuid: string) => loadOrganization(sql, uuid);

const actorType = (actor: AdminActor) => (actor.is_super_admin ? ("super_admin" as const) : ("user" as const));

const orgAudit = (
  actor: AdminActor,
  action: string,
  org: { uuid: string },
  meta: RequestMeta,
  t: Db,
  target?: { type: string; uuid: string },
  details?: Record<string, unknown>,
) =>
  writeAudit(
    {
      actorType: actorType(actor),
      actorUserUuid: actor.uuid,
      action,
      targetType: target?.type ?? "organization",
      targetUuid: target?.uuid ?? org.uuid,
      organizationUuid: org.uuid,
      ip: meta.ip,
      details,
    },
    t,
  );

/** A new organization on a 14-day trial, with its owner when one is named (an existing person). */
export const createOrganization = async (actor: AdminActor, input: { name: string; owner_uuid?: string | null }, meta: RequestMeta) => {
  const uuid = await tx(async (t) => {
    const owner = input.owner_uuid ? await lockTarget(actor, input.owner_uuid, t, { allowSelf: true }) : null;
    if (owner) {
      const existing = await currentMembership(t, owner.id);
      if (existing) throw alreadyInOrganization(existing.organization_name);
    }
    const org = await insertOrganization(t, input.name, actor.id);
    await orgAudit(actor, "organization.created", org, meta, t, undefined, { name: org.name, trial_ends_at: iso(org.trial_ends_at) });
    if (owner) {
      await insertMembership(t, org, owner.id, "owner", actor.id);
      await orgAudit(actor, "organization.member_added", org, meta, t, { type: "user", uuid: owner.uuid }, { role: "owner" });
    }
    return org.uuid;
  });
  return getOrganization(uuid);
};

export const renameOrganization = async (actor: AdminActor, uuid: string, name: string, meta: RequestMeta) => {
  await tx(async (t) => {
    const org = await lockOrganization(t, uuid);
    const clean = name.trim().replace(/\s+/g, " ");
    if (clean === org.name) return;
    await assertNameFree(t, clean, org.id);
    await t`update organizations set name = ${clean}, updated_at = ${new Date()} where id = ${org.id}`;
    await orgAudit(actor, "organization.renamed", org, meta, t, undefined, { from: org.name, to: clean });
  });
  return getOrganization(uuid);
};

/** Ends the desktop and portal sessions of everyone in the organization (when it is suspended). */
const endMembersSessions = async (t: Db, org: OrgRow) => {
  const members = await t`select user_id from organization_members where organization_id = ${org.id} and removed_at is null`;
  let ended = 0;
  for (const m of members) {
    // The reason released desktop apps already understand: they sign out and say to ask the admin.
    ended += await revokeSessions(t, { userId: m.user_id, client: "desktop" }, REVOKE_REASONS.desktopAccessOff);
    ended += await revokeSessions(t, { userId: m.user_id, client: "portal_web" }, "organization_suspended");
  }
  return ended;
};

export interface StatusInput {
  status: OrgStatus;
  /** Why; required to suspend. */
  reason?: string | null;
  /** trial only: days added to the trial (from today, or from its end when that is later). */
  trial_days?: number;
}

/**
 * Trial (start or extend), active, or suspended. The trial end is shown, never enforced: the
 * super admin decides what happens when it passes.
 */
export const setOrganizationStatus = async (actor: AdminActor, uuid: string, input: StatusInput, meta: RequestMeta) => {
  await tx(async (t) => {
    const org = await lockOrganization(t, uuid);
    const now = new Date();
    const reason = input.reason?.trim() || null;
    if (input.status === "suspended" && !reason) throw createError("Say why the organization is suspended.", "REASON_REQUIRED", 400);
    let trialEnds = org.trial_ends_at ? new Date(org.trial_ends_at) : null;
    if (input.status === "trial") {
      const days = input.trial_days ?? 0;
      if (days < 1) throw createError("Choose how many days to add to the trial.", "TRIAL_DAYS_REQUIRED", 400);
      const from = org.status === "trial" && trialEnds && trialEnds > now ? trialEnds : now;
      trialEnds = new Date(from.getTime() + days * 86_400_000);
    } else if (input.status === org.status) {
      return;
    }
    await t`
      update organizations set status = ${input.status}, status_reason = ${reason}, status_changed_at = ${now},
             trial_ends_at = ${trialEnds}, updated_at = ${now}
       where id = ${org.id}`;
    const sessionsEnded = input.status === "suspended" ? await endMembersSessions(t, org) : 0;
    await orgAudit(actor, "organization.status_changed", org, meta, t, undefined, {
      from: org.status,
      to: input.status,
      trial_ends_at: iso(trialEnds),
      reason,
      sessions_ended: sessionsEnded,
    });
  });
  return getOrganization(uuid);
};

/**
 * Deletes an empty organization (no people, no synced projects), for one created by mistake. The
 * row stays, hidden, for the audit trail.
 */
export const deleteOrganization = async (actor: AdminActor, uuid: string, meta: RequestMeta) => {
  await tx(async (t) => {
    const org = await lockOrganization(t, uuid);
    const [{ members }] = await t`select count(*)::int as members from organization_members where organization_id = ${org.id} and removed_at is null`;
    if (members > 0) throw createError("Remove its people first.", "ORGANIZATION_NOT_EMPTY", 409);
    const [{ projects }] = await t`select count(*)::int as projects from projects where organization_id = ${org.id}`;
    if (projects > 0) throw createError("This organization has synced projects, so it can't be deleted. Suspend it instead.", "ORGANIZATION_HAS_PROJECTS", 409);
    const now = new Date();
    await t`update organizations set deleted_at = ${now}, updated_at = ${now} where id = ${org.id}`;
    await orgAudit(actor, "organization.deleted", org, meta, t, undefined, { name: org.name });
  });
  return { deleted: true };
};

// ------------------------------------------------------------------ people

const membershipIn = async (t: Db, org: OrgRow, userId: string) => {
  const membership = await currentMembership(t, userId);
  if (!membership || membership.organization_id !== org.id) {
    throw createError("This person is not in this organization. Refresh the list.", "NOT_A_MEMBER", 404);
  }
  return membership;
};

/**
 * Adds an existing person. Someone in another organization is refused unless `move` is set; a
 * move ends their sessions, so their desktop app signs in again under the new organization.
 */
export const addMember = async (
  actor: AdminActor,
  orgUuid: string,
  input: { user_uuid: string; role: OrgRole; move?: boolean },
  meta: RequestMeta,
) => {
  await tx(async (t) => {
    const org = await lockOrganization(t, orgUuid);
    const person = await lockTarget(actor, input.user_uuid, t, { allowSelf: true });
    const existing = await currentMembership(t, person.id);
    if (existing) {
      if (existing.organization_id === org.id) throw createError("This person is already in this organization.", "ALREADY_MEMBER", 409);
      if (!input.move) throw alreadyInOrganization(existing.organization_name);
      if (existing.role === "owner") {
        throw createError(`This person owns ${existing.organization_name}. Give that organization another owner first.`, "OWNER_CANNOT_MOVE", 409);
      }
      await endMembership(t, existing.id, actor.id);
      await revokeSessions(t, { userId: person.id, client: "desktop" }, "organization_changed");
      await revokeSessions(t, { userId: person.id, client: "portal_web" }, "organization_changed");
      await orgAudit(actor, "organization.member_removed", { uuid: existing.organization_uuid }, meta, t, { type: "user", uuid: person.uuid }, {
        moved_to: org.uuid,
      });
    }
    await insertMembership(t, org, person.id, input.role, actor.id);
    await orgAudit(actor, "organization.member_added", org, meta, t, { type: "user", uuid: person.uuid }, {
      role: input.role,
      moved_from: existing?.organization_uuid ?? null,
    });
  });
  return getOrganization(orgUuid);
};

/**
 * Changes a person's role. Making someone the owner hands the role over: the old owner becomes an
 * admin. The owner's own role changes only that way. Losing owner or admin ends portal sessions.
 */
export const setMemberRole = async (actor: AdminActor, orgUuid: string, userUuid: string, role: OrgRole, meta: RequestMeta) => {
  await tx(async (t) => {
    const org = await lockOrganization(t, orgUuid);
    const person = await lockTarget(actor, userUuid, t, { allowSelf: true });
    const membership = await membershipIn(t, org, person.id);
    if (membership.role === role) return;
    if (membership.role === "owner") {
      throw createError("Make someone else the owner first; this person then becomes an admin.", "ORGANIZATION_NEEDS_OWNER", 409);
    }
    const now = new Date();
    if (role === "owner") {
      const [previous] = await t`
        select m.id, u.uuid as user_uuid from organization_members m join users u on u.id = m.user_id
         where m.organization_id = ${org.id} and m.role = 'owner' and m.removed_at is null
         for update of m`;
      if (previous) {
        await t`update organization_members set role = 'admin', updated_at = ${now} where id = ${previous.id}`;
        await orgAudit(actor, "organization.member_role_changed", org, meta, t, { type: "user", uuid: previous.user_uuid }, { from: "owner", to: "admin" });
      }
    }
    await t`update organization_members set role = ${role}, updated_at = ${now} where id = ${membership.id}`;
    if (role === "member") await revokeSessions(t, { userId: person.id, client: "portal_web" }, "portal_access_removed");
    await orgAudit(actor, "organization.member_role_changed", org, meta, t, { type: "user", uuid: person.uuid }, { from: membership.role, to: role });
  });
  return getOrganization(orgUuid);
};

/**
 * Takes a person out of the organization. Their synced projects stay with the organization. A
 * customer's person also loses the desktop app (MobPilot comes with an organization); MobPilot's
 * own admins keep it. Every session of theirs ends.
 */
export const removeMember = async (actor: AdminActor, orgUuid: string, userUuid: string, meta: RequestMeta) => {
  await tx(async (t) => {
    const org = await lockOrganization(t, orgUuid);
    const person = await lockTarget(actor, userUuid, t, { allowSelf: true });
    const membership = await membershipIn(t, org, person.id);
    if (membership.role === "owner") {
      throw createError("Make someone else the owner before removing this person.", "ORGANIZATION_NEEDS_OWNER", 409);
    }
    await endMembership(t, membership.id, actor.id);
    const staff = roleRank(Array.isArray(person.roles) ? person.roles : []) > 0;
    if (!staff && person.desktop_access) {
      await t`update users set desktop_access = false, invite_status = null, updated_at = ${new Date()} where id = ${person.id}`;
    }
    // A customer's app says access was turned off; an admin's simply signs in again.
    await revokeSessions(t, { userId: person.id, client: "desktop" }, staff ? "organization_removed" : REVOKE_REASONS.desktopAccessOff);
    await revokeSessions(t, { userId: person.id, client: "portal_web" }, "organization_removed");
    await orgAudit(actor, "organization.member_removed", org, meta, t, { type: "user", uuid: person.uuid }, {
      role: membership.role,
      desktop_access_off: !staff,
    });
  });
  return getOrganization(orgUuid);
};
