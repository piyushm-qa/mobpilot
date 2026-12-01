import { Op, literal } from "sequelize";
import { db } from "../models";
import { findAllOrganization, findOneOrganization, updateOrganization } from "../repositories/OrganizationRepository";
import { writeOrgAudit, writePlatformAudit } from "./auditService";
import { provisionTenantSchema } from "../utils/tenantProvisioner";
import { assertSchemaName } from "../utils/tenantContext";
import { tryAdvisoryXactLock } from "../utils/dbLocks";
import { clock } from "../utils/clock";

/** A `running` claim older than this is treated as abandoned (worker crashed) and taken over. */
export const PROVISIONING_LEASE_MS = 10 * 60 * 1000;
/** After this many failed attempts only an owner/admin retry (or the CLI) starts it again. */
export const MAX_AUTOMATIC_ATTEMPTS = 5;

const MESSAGE_LIMIT = 500;

/** A failure reason that is safe to keep: no connection strings. */
const sanitize = (error: any): string => {
  const raw = String(error?.message ?? error ?? "Unknown error");
  return raw
    .replace(/postgres(ql)?:\/\/[^\s]+/gi, "[database]")
    .replace(/rediss?:\/\/[^\s]+/gi, "[redis]")
    .slice(0, MESSAGE_LIMIT);
};

/**
 * Claims an organization for provisioning with one conditional update, so two workers (or a
 * worker and the backstop) never build the same schema at once. Returns false when another
 * process holds a live claim or the organization is already ready.
 */
const claim = async (organizationId: string, force: boolean): Promise<boolean> => {
  const now = clock.now();
  const leaseExpired = new Date(now.getTime() - PROVISIONING_LEASE_MS);
  const [count] = await updateOrganization(
    {
      provisioning_status: "running",
      provisioning_attempts: literal("provisioning_attempts + 1"),
      provisioning_started_at: now,
      provisioning_error: null,
      updated_at: now,
    },
    {
      where: {
        id: organizationId,
        [Op.or]: [
          { provisioning_status: { [Op.in]: force ? ["pending", "failed", "running"] : ["pending", "failed"] } },
          { provisioning_status: "running", provisioning_started_at: { [Op.lt]: leaseExpired } },
        ],
      },
    }
  );
  return count === 1;
};

/**
 * Builds the schema of one organization and records the outcome on its registry row (the source
 * of truth the UI polls). Never throws: the row says `ready` or `failed`, so the queue message is
 * done either way and retries go through the backstop.
 */
export const handleProvisioningJob = async (
  data: { organization_id: string },
  options: { force?: boolean; log?: (message: string) => void } = {}
): Promise<"ready" | "failed" | "skipped"> => {
  const organizationId = String(data?.organization_id ?? "");
  if (!/^[1-9][0-9]*$/.test(organizationId)) return "skipped";
  if (!(await claim(organizationId, Boolean(options.force)))) return "skipped";

  const org = await findOneOrganization({ where: { id: organizationId } });
  if (!org) return "skipped";
  const schema = assertSchemaName(org.get("schema_name"));
  const fresh = !org.get("provisioned_at");
  try {
    const result = await provisionTenantSchema(schema, { fresh, log: options.log });
    await db.sequelize.transaction(async (transaction: any) => {
      await updateOrganization(
        { provisioning_status: "ready", provisioned_at: clock.now(), provisioning_error: null, updated_at: clock.now() },
        { where: { id: organizationId }, transaction }
      );
      await writePlatformAudit(
        {
          actorType: "system",
          action: "organization.provisioned",
          targetType: "organization",
          targetUuid: org.get("uuid"),
          organizationUuid: org.get("uuid"),
          details: { attempt: org.get("provisioning_attempts"), migrations_applied: result.migrationsApplied.length },
        },
        transaction
      );
    });
    if (fresh) {
      await writeOrgAudit(schema, {
        actorType: "system",
        action: "organization.schema_initialized",
        targetType: "organization",
        targetUuid: org.get("uuid"),
      });
    }
    return "ready";
  } catch (error) {
    const reason = sanitize(error);
    console.error(`Provisioning ${schema} failed:`, error);
    await db.sequelize.transaction(async (transaction: any) => {
      await updateOrganization(
        { provisioning_status: "failed", provisioning_error: reason, updated_at: clock.now() },
        { where: { id: organizationId }, transaction }
      );
      await writePlatformAudit(
        {
          actorType: "system",
          action: "organization.provisioning_failed",
          targetType: "organization",
          targetUuid: org.get("uuid"),
          organizationUuid: org.get("uuid"),
          details: { attempt: org.get("provisioning_attempts"), reason },
        },
        transaction
      );
    });
    return "failed";
  }
};

/** CLI: provision (or re-run every idempotent step for) one organization right now. */
export const provisionOrganizationNow = async (organizationId: string, log: (m: string) => void) => {
  const org = await findOneOrganization({ where: { id: organizationId } });
  if (!org) throw new Error("Organization not found");
  if (org.get("provisioning_status") === "ready") {
    await provisionTenantSchema(assertSchemaName(org.get("schema_name")), { fresh: false, log });
    log(`${org.get("schema_name")}: already ready; migrations and seeds re-applied`);
    return;
  }
  const outcome = await handleProvisioningJob({ organization_id: organizationId }, { force: true, log });
  log(`${org.get("schema_name")}: ${outcome}`);
  if (outcome === "failed") {
    const after = await findOneOrganization({ where: { id: organizationId }, attributes: ["provisioning_error"] });
    throw new Error(after?.get("provisioning_error") ?? "Provisioning failed");
  }
};

/** Organizations the backstop should (re)provision now. */
export const findDueOrganizationIds = async (): Promise<string[]> => {
  const now = clock.now().getTime();
  const candidates = await findAllOrganization({
    where: { provisioning_status: { [Op.ne]: "ready" } },
    attributes: ["id", "provisioning_status", "provisioning_attempts", "provisioning_started_at", "updated_at"],
    order: [["id", "ASC"]],
    limit: 50,
  });
  return candidates
    .filter((org: any) => {
      const status = org.get("provisioning_status");
      const attempts = Number(org.get("provisioning_attempts") ?? 0);
      const updated = new Date(org.get("updated_at")).getTime();
      const started = org.get("provisioning_started_at") ? new Date(org.get("provisioning_started_at")).getTime() : 0;
      return (
        (status === "pending" && now - updated > 60_000) ||
        (status === "running" && now - started > PROVISIONING_LEASE_MS) ||
        (status === "failed" && attempts < MAX_AUTOMATIC_ATTEMPTS && now - updated > 60_000 * 2 ** Math.max(0, attempts - 1))
      );
    })
    .map((org: any) => String(org.get("id")));
};

/**
 * Backstop, run every minute by the worker: finishes organizations whose job was lost (Redis
 * down, worker crash) and retries failures with backoff (1, 2, 4, 8 minutes). A short transaction
 * with an advisory lock lets one worker pick the due organizations; the work itself runs outside
 * that transaction (it can take longer than Postgres allows a transaction to sit idle), and each
 * organization's conditional claim stops two workers from building the same schema.
 */
export const runProvisioningBackstop = async (log: (m: string) => void = () => undefined): Promise<number> => {
  const due: string[] = await db.sequelize.transaction(async (transaction: any) => {
    if (!(await tryAdvisoryXactLock("mobpilot:provisioning-backstop", transaction))) return [];
    return findDueOrganizationIds();
  });
  let handled = 0;
  for (const id of due) {
    log(`backstop: provisioning organization ${id}`);
    if ((await handleProvisioningJob({ organization_id: id }, { log })) !== "skipped") handled++;
  }
  return handled;
};
