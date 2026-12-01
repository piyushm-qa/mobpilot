import { Op } from "sequelize";
import { db } from "../models";
import { createError } from "../helpers/common";
import { MembershipRole, RolePermissionScope } from "../helpers/constants";
import { findOneOrgPermission } from "../repositories/tenant/OrgPermissionRepository";
import { findOneOrgRole } from "../repositories/tenant/OrgRoleRepository";
import { findOneOrgRolePermission } from "../repositories/tenant/OrgRolePermissionRepository";
import { assertSchemaName } from "../utils/tenantContext";

export interface TenantContext {
  organization: any;
  membership: any;
  role: MembershipRole;
  /** org_<id>: the only value tenant repositories accept. */
  schema: string;
}

const notFound = () => createError("Not found.", "NOT_FOUND", 404);

/**
 * The only way to obtain an organization schema name for a request.
 *
 * Loads the organization by its public uuid together with the caller's ACTIVE membership.
 * A non-member gets exactly the same 404 as a missing organization, so ids cannot be probed.
 * With requireReady, an organization whose schema is still being built answers
 * 409 ORGANIZATION_NOT_READY with Retry-After, so the client keeps its loading state.
 */
export const resolveTenant = async (
  userId: string,
  organizationUuid: string,
  options: { requireReady?: boolean } = {}
): Promise<TenantContext> => {
  const membership = await db.Membership.findOne({
    where: { user_id: userId, status: "active" },
    include: [
      {
        model: db.Organization,
        as: "organization",
        required: true,
        where: { uuid: organizationUuid, status: { [Op.ne]: "deleted" } },
      },
    ],
  });
  if (!membership) throw notFound();
  const organization = (membership as any).organization;
  if (options.requireReady && organization.get("provisioning_status") !== "ready") {
    throw Object.assign(
      createError("This organization is still being set up. Try again in a moment.", "ORGANIZATION_NOT_READY", 409, {
        provisioning_status: organization.get("provisioning_status"),
      }),
      { retryAfterSec: 2 }
    );
  }
  return {
    organization,
    membership,
    role: membership.get("role") as MembershipRole,
    schema: assertSchemaName(organization.get("schema_name")),
  };
};

/**
 * Checks an organization permission against the organization's own role matrix (two-tier RBAC).
 * The matrix scope decides where it applies; the caller says what it knows about the target:
 *   all     always
 *   project only when the member belongs to the project
 *   own     only when the item is the member's own
 *   shared  only when the item is shared with them
 * Throws 403 FORBIDDEN otherwise. Returns the scope that granted it.
 */
export const assertOrgPermission = async (
  tenant: Pick<TenantContext, "schema" | "role">,
  permissionKey: string,
  target: { isProjectMember?: boolean; isOwn?: boolean; isShared?: boolean } = {}
): Promise<RolePermissionScope> => {
  const forbidden = () => createError("You do not have permission to do this.", "FORBIDDEN", 403);
  const role = await findOneOrgRole(tenant.schema, { where: { key: tenant.role, is_active: true }, attributes: ["id"] });
  const permission = await findOneOrgPermission(tenant.schema, { where: { key: permissionKey, is_active: true }, attributes: ["id"] });
  if (!role || !permission) throw forbidden();
  const link = await findOneOrgRolePermission(tenant.schema, {
    where: { role_id: role.get("id"), permission_id: permission.get("id") },
    attributes: ["scope"],
  });
  const scope = link?.get("scope") as RolePermissionScope | undefined;
  const allowed =
    scope === "all" ||
    (scope === "project" && target.isProjectMember === true) ||
    (scope === "own" && target.isOwn === true) ||
    (scope === "shared" && target.isShared === true);
  if (!allowed || !scope) throw forbidden();
  return scope;
};
