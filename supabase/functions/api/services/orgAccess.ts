import { type Db, sql } from "../lib/db.ts";
import { type OrgRole, type OrgStatus, PORTAL_ROLES } from "../lib/constants.ts";

/**
 * A person's organization (one per person for now): who may use the organization portal, and
 * whether the organization is suspended. Read on every request, so a change applies at once.
 */
export interface Membership {
  organization_id: string;
  organization_uuid: string;
  name: string;
  slug: string;
  status: OrgStatus;
  trial_ends_at: Date | null;
  role: OrgRole;
}

export const loadMembership = async (userId: string, t: Db = sql): Promise<Membership | null> => {
  const [row] = await t`
    select o.id as organization_id, o.uuid as organization_uuid, o.name, o.slug, o.status, o.trial_ends_at, m.role
      from organization_members m
      join organizations o on o.id = m.organization_id and o.deleted_at is null
     where m.user_id = ${userId} and m.removed_at is null
     limit 1`;
  return (row as Membership | undefined) ?? null;
};

/** Owners and admins of an organization that is not suspended. */
export const canUsePortal = (m: Membership | null): boolean =>
  Boolean(m && PORTAL_ROLES.includes(m.role) && m.status !== "suspended");

const DAY = 86_400_000;

/** Days left in a trial, rounded up (1 on the last day, 0 or less once it ended), or null when not on trial. */
export const trialDaysLeft = (status: string, trialEndsAt: Date | string | null, now = new Date()): number | null => {
  if (status !== "trial" || !trialEndsAt) return null;
  return Math.ceil((new Date(trialEndsAt).getTime() - now.getTime()) / DAY);
};

export interface MembershipDto {
  uuid: string;
  name: string;
  role: OrgRole;
  status: OrgStatus;
  trial_ends_at: string | null;
  trial_days_left: number | null;
}

/** What the person's own apps see about their organization. */
export const membershipDto = (m: Membership | null): MembershipDto | null =>
  m
    ? {
      uuid: m.organization_uuid,
      name: m.name,
      role: m.role,
      status: m.status,
      trial_ends_at: m.trial_ends_at ? new Date(m.trial_ends_at).toISOString() : null,
      trial_days_left: trialDaysLeft(m.status, m.trial_ends_at),
    }
    : null;
