import { advisoryXactLock, type Db } from "../lib/db.ts";
import { createError } from "../lib/http.ts";
import { type OrgRole, type OrgStatus, TRIAL_DAYS } from "../lib/constants.ts";

/**
 * Organization rows inside a caller's transaction: lock, create, and the person's membership.
 * Shared by the admin panel's people (add, approve) and its organizations, so both apply the same
 * rules: one organization per person, one owner per organization.
 */

export const orgNotFound = () => createError("This organization no longer exists. Refresh the list.", "ORGANIZATION_NOT_FOUND", 404);

export interface OrgRow {
  id: string;
  uuid: string;
  name: string;
  status: OrgStatus;
  trial_ends_at: Date | null;
}

/** The organization under a row lock, so two admins changing it at once apply one after the other. */
export const lockOrganization = async (t: Db, uuid: string): Promise<OrgRow> => {
  const [row] = await t`
    select id, uuid, name, status, trial_ends_at from organizations
     where uuid = ${uuid} and deleted_at is null
     for update`;
  if (!row) throw orgNotFound();
  return row as OrgRow;
};

/** "Acme QA Labs" → "acme-qa-labs"; letters other than a-z fall away ("org" when nothing is left). */
export const slugBase = (name: string): string => {
  const base = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50)
    .replace(/-+$/g, "");
  return base.length >= 2 ? base : "org";
};

/** A slug no other organization uses: the name's, else the name's with the next free number. */
const freeSlug = async (t: Db, name: string): Promise<string> => {
  const base = slugBase(name);
  await advisoryXactLock(t, "organization_slug");
  // base holds only a-z, 0-9 and "-", so it is safe inside the pattern.
  const taken = await t`
    select slug from organizations
     where deleted_at is null and (slug = ${base} or slug ~ ${`^${base}-[0-9]+$`})`;
  if (!taken.length) return base;
  const numbers = taken.map((r: { slug: string }) => (r.slug === base ? 1 : Number(r.slug.slice(base.length + 1)) || 1));
  return `${base}-${Math.max(...numbers) + 1}`;
};

export const nameTaken = () => createError("Another organization already has this name.", "ORGANIZATION_NAME_TAKEN", 409);

/** Refuses a name another organization already has (case and spaces ignored). */
export const assertNameFree = async (t: Db, name: string, exceptId?: string) => {
  await advisoryXactLock(t, "organization_name");
  const [row] = await t`
    select 1 from organizations
     where deleted_at is null and lower(btrim(name)) = lower(btrim(${name}))
       ${exceptId ? t`and id <> ${exceptId}` : t``}`;
  if (row) throw nameTaken();
};

/** A new organization on a free trial that ends in TRIAL_DAYS days. */
export const insertOrganization = async (t: Db, name: string, createdBy: string, now = new Date()): Promise<OrgRow> => {
  const clean = name.trim().replace(/\s+/g, " ");
  await assertNameFree(t, clean);
  const slug = await freeSlug(t, clean);
  const trialEnds = new Date(now.getTime() + TRIAL_DAYS * 86_400_000);
  const [row] = await t`
    insert into organizations (name, slug, status, status_changed_at, trial_ends_at, created_by, created_at)
    values (${clean}, ${slug}, 'trial', ${now}, ${trialEnds}, ${createdBy}, ${now})
    returning id, uuid, name, status, trial_ends_at`;
  return row as OrgRow;
};

export interface MembershipRow {
  id: string;
  role: OrgRole;
  organization_id: string;
  organization_uuid: string;
  organization_name: string;
}

/** The person's current membership, locked. Call after locking the person's row. */
export const currentMembership = async (t: Db, userId: string): Promise<MembershipRow | null> => {
  const [row] = await t`
    select m.id, m.role, o.id as organization_id, o.uuid as organization_uuid, o.name as organization_name
      from organization_members m
      join organizations o on o.id = m.organization_id
     where m.user_id = ${userId} and m.removed_at is null
     for update of m`;
  return (row as MembershipRow | undefined) ?? null;
};

export const alreadyInOrganization = (name: string) =>
  createError(`This person already belongs to ${name}. Move them instead.`, "ALREADY_IN_ORGANIZATION", 409, { organization: name });

/**
 * Adds the person to the organization (locked by the caller). An organization has one owner: a
 * second one is refused here; setMemberRole hands the role over.
 */
export const insertMembership = async (t: Db, org: OrgRow, userId: string, role: OrgRole, createdBy: string, now = new Date()) => {
  const existing = await currentMembership(t, userId);
  if (existing) throw alreadyInOrganization(existing.organization_name);
  if (role === "owner") {
    const [owner] = await t`select 1 from organization_members where organization_id = ${org.id} and role = 'owner' and removed_at is null`;
    if (owner) throw createError("This organization already has an owner. Change the owner's role first.", "ORGANIZATION_HAS_OWNER", 409);
  }
  await t`
    insert into organization_members (organization_id, user_id, role, created_by, created_at)
    values (${org.id}, ${userId}, ${role}, ${createdBy}, ${now})`;
};

/** Ends a membership; the row stays for history. */
export const endMembership = async (t: Db, membershipId: string, removedBy: string, now = new Date()) => {
  await t`update organization_members set removed_at = ${now}, removed_by = ${removedBy}, updated_at = ${now} where id = ${membershipId}`;
};
