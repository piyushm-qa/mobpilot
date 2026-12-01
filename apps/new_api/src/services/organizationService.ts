import { randomBytes } from "crypto";
import { Op, Transaction, UniqueConstraintError } from "sequelize";
import { db } from "../models";
import { createError } from "../helpers/common";
import { MembershipRole, OrganizationStatus, ProvisioningStatus } from "../helpers/constants";
import { findOneUser, updateUser } from "../repositories/UserRepository";
import { countOrganization, createOrganization, findOneOrganization, updateOrganization } from "../repositories/OrganizationRepository";
import { createMembership, findAllMembership } from "../repositories/MembershipRepository";
import { writePlatformAudit } from "./auditService";
import { resolveTenant } from "./organizationAccessService";
import { enqueueTenantProvisioning } from "./tenantJobs";
import { RequestMeta } from "./sessionService";
import { AUTH } from "../utils/authConfig";
import { clock } from "../utils/clock";

export interface OrganizationDto {
  uuid: string;
  name: string;
  slug: string;
  time_zone: string;
  status: OrganizationStatus;
  trial_ends_at: string | null;
  trial_days_left: number | null;
  role: MembershipRole;
  /** pending → running → ready, or failed. The UI shows a loading state until `ready`. */
  provisioning_status: ProvisioningStatus;
  created_at: string;
}

const DAY = 86_400_000;

export const slugify = (name: string): string => {
  const s = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return s || "org";
};

/** BR-13: a trial past its end is shown read-only on every request, even before a job updates it. */
export const toOrganizationDto = (org: any, role: MembershipRole): OrganizationDto => {
  const now = clock.now();
  let status = org.get("status") as OrganizationStatus;
  let daysLeft: number | null = null;
  const trialEnds = org.get("trial_ends_at") as Date | null;
  if (status === "trial" && trialEnds) {
    if (trialEnds <= now) status = "read_only";
    else daysLeft = Math.ceil((trialEnds.getTime() - now.getTime()) / DAY);
  }
  return {
    uuid: org.get("uuid"),
    name: org.get("name"),
    slug: org.get("slug"),
    time_zone: org.get("time_zone"),
    status,
    trial_ends_at: trialEnds ? trialEnds.toISOString() : null,
    trial_days_left: daysLeft,
    role,
    provisioning_status: org.get("provisioning_status"),
    created_at: new Date(org.get("created_at")).toISOString(),
  };
};

/**
 * Creates an organization with the caller as Owner (workflow 01) and asks the tenant worker to
 * build its schema. BR-06 verified email, BR-07 name, BR-08 one free trial per user,
 * BR-09 three per day, BR-10 14-day trial. The request only records intent: the schema is created
 * in the background and the client polls provisioning_status (.claude/docs/bulk-processing.md:35-39).
 * With an Idempotency-Key, repeating the request returns the same organization.
 */
export const createOrganizationService = async (
  user: { id: string; uuid: string; email_verified: boolean },
  input: { name: string; time_zone?: string },
  idempotencyKey: string | undefined,
  meta: RequestMeta
): Promise<{ organization: OrganizationDto; created: boolean }> => {
  if (!user.email_verified) {
    throw createError("Verify your email before creating an organization.", "EMAIL_NOT_VERIFIED", 403);
  }
  const result = await db.sequelize.transaction(async (transaction: Transaction) => {
    const now = clock.now();
    // Lock the account row: concurrent requests cannot both take the free trial or pass the daily limit.
    const account = await findOneUser({ where: { id: user.id }, attributes: ["id", "trial_used_at"], lock: transaction.LOCK.UPDATE, transaction });
    if (idempotencyKey) {
      const existing = await findOneOrganization({ where: { created_by: user.id, creation_idempotency_key: idempotencyKey }, transaction });
      if (existing) return { org: existing, created: false };
    }
    const recentWhere = { created_by: user.id, created_at: { [Op.gt]: new Date(now.getTime() - DAY) } };
    if ((await countOrganization({ where: recentWhere, transaction })) >= AUTH.orgsPerUserPerDay) {
      const oldest = await findOneOrganization({ where: recentWhere, order: [["created_at", "ASC"]], attributes: ["created_at"], transaction });
      const retryAfterSec = Math.max(60, Math.ceil(((oldest?.get("created_at") as Date).getTime() + DAY - now.getTime()) / 1000));
      throw Object.assign(
        createError(`You can create up to ${AUTH.orgsPerUserPerDay} organizations a day. Try again tomorrow.`, "ORG_LIMIT_REACHED", 429),
        { retryAfterSec }
      );
    }
    const firstTrial = !account?.get("trial_used_at");
    const status: OrganizationStatus = firstTrial ? "trial" : "read_only";

    // Slugs are unique platform-wide: rely on the unique index and retry with a random suffix,
    // each attempt in its own savepoint so a collision does not abort the transaction.
    const base = slugify(input.name);
    let slug = base;
    let org: any;
    for (let attempt = 0; ; attempt++) {
      try {
        org = await db.sequelize.transaction({ transaction }, (savepoint: Transaction) =>
          createOrganization(
            {
              name: input.name.trim(),
              slug,
              time_zone: input.time_zone ?? "UTC",
              status,
              status_reason: firstTrial ? "trial_started" : "trial_already_used",
              status_changed_at: now,
              trial_ends_at: firstTrial ? new Date(now.getTime() + AUTH.trialDays * DAY) : null,
              created_by: user.id,
              provisioning_status: "pending",
              creation_idempotency_key: idempotencyKey ?? null,
              created_at: now,
              updated_at: now,
            },
            { transaction: savepoint }
          )
        );
        break;
      } catch (error) {
        const slugTaken = error instanceof UniqueConstraintError && Object.keys((error as any).fields ?? {}).includes("slug");
        if (!slugTaken || attempt >= 5) throw error;
        slug = `${base.slice(0, 33)}-${randomBytes(3).toString("hex")}`;
      }
    }
    // The generated schema_name (org_<id>) is read back from the database.
    org = await findOneOrganization({ where: { id: org.get("id") }, transaction });
    await createMembership({ organization_id: org.get("id"), user_id: user.id, role: "owner", status: "active", created_at: now, updated_at: now }, { transaction });
    await updateUser(
      { ...(firstTrial ? { trial_used_at: now } : {}), last_organization_id: org.get("id"), updated_at: now },
      { where: { id: user.id }, transaction }
    );
    await writePlatformAudit(
      {
        actorType: "user",
        actorUserUuid: user.uuid,
        action: "organization.created",
        targetType: "organization",
        targetUuid: org.get("uuid"),
        organizationUuid: org.get("uuid"),
        ip: meta.ip,
        details: { status },
      },
      transaction
    );
    return { org, created: true };
  });

  // After commit only. If Redis is down, the worker's backstop provisions it within a minute.
  if (result.created || result.org.get("provisioning_status") === "pending") {
    await enqueueTenantProvisioning(result.org.get("id")).catch((error) => console.error("enqueueing provisioning failed:", error));
  }
  return { organization: toOrganizationDto(result.org, "owner"), created: result.created };
};

/** Organizations where the user has an active membership (for the switcher). */
export const listOrganizationsForUser = async (userId: string): Promise<OrganizationDto[]> => {
  const memberships = await findAllMembership({
    where: { user_id: userId, status: "active" },
    include: [{ model: db.Organization, as: "organization", required: true, where: { status: { [Op.ne]: "deleted" } } }],
  });
  return memberships
    .map((m: any) => toOrganizationDto(m.organization, m.get("role")))
    .sort((a: OrganizationDto, b: OrganizationDto) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
};

/** Any active member can read the organization, including while its schema is being built. */
export const getOrganizationForUser = async (userId: string, organizationUuid: string): Promise<OrganizationDto> => {
  const tenant = await resolveTenant(userId, organizationUuid);
  return toOrganizationDto(tenant.organization, tenant.role);
};

/**
 * Owner or Admin: start provisioning again after it failed. Repeating it, or calling it while
 * provisioning is pending, running or done, changes nothing and returns the current state.
 */
export const retryProvisioningService = async (
  user: { id: string; uuid: string },
  organizationUuid: string,
  meta: RequestMeta
): Promise<OrganizationDto> => {
  const tenant = await resolveTenant(user.id, organizationUuid);
  if (tenant.role !== "owner" && tenant.role !== "admin") {
    throw createError("Only the Owner or an Admin can retry setting up the organization.", "FORBIDDEN", 403);
  }
  const orgId = tenant.organization.get("id");
  const restarted = await db.sequelize.transaction(async (transaction: Transaction) => {
    const [count] = await updateOrganization(
      { provisioning_status: "pending", provisioning_error: null, updated_at: clock.now() },
      { where: { id: orgId, provisioning_status: "failed" }, transaction }
    );
    if (count === 1) {
      await writePlatformAudit(
        {
          actorType: "user",
          actorUserUuid: user.uuid,
          action: "organization.provisioning_retried",
          targetType: "organization",
          targetUuid: organizationUuid,
          organizationUuid,
          ip: meta.ip,
        },
        transaction
      );
    }
    return count === 1;
  });
  if (restarted) await enqueueTenantProvisioning(orgId).catch((error) => console.error("enqueueing provisioning failed:", error));
  const fresh = await findOneOrganization({ where: { id: orgId } });
  return toOrganizationDto(fresh, tenant.role);
};
