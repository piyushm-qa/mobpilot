import { db } from "../../models";
import type { OrgRolePermissionAttributes } from "../../models/tenant/OrgRolePermission";
import { tenantModel } from "../../utils/tenantContext";
import { SeedOptions, syncLinks } from "../helpers";
import { ORG_PERMISSIONS, ORG_ROLES } from "./orgRbacMatrix";

/** The permission matrix rows (role key, permission key, scope) the code defines. */
export const desiredMatrix = () =>
  ORG_PERMISSIONS.flatMap((p) =>
    Object.entries(p.grants).map(([role, scope]) => ({ role, permission: p.key, scope: scope! }))
  );

/**
 * Makes the system roles' links match the matrix exactly: missing links are added, scopes are
 * corrected, links the matrix no longer lists are removed. Nobody edits these links by hand.
 */
export const seedOrgRolePermissions = async (opts: SeedOptions) => {
  const roles = await tenantModel(db.tenant.OrgRole, opts.schema!).findAll({
    where: { key: ORG_ROLES.map((r) => r.key) },
    attributes: ["id", "key"],
    transaction: opts.transaction,
  });
  const permissions = await tenantModel(db.tenant.OrgPermission, opts.schema!).findAll({
    attributes: ["id", "key"],
    transaction: opts.transaction,
  });
  const roleId = new Map<string, string>(roles.map((r: any) => [r.get("key"), r.get("id")]));
  const permissionId = new Map<string, string>(permissions.map((p: any) => [p.get("key"), p.get("id")]));
  const links: Partial<OrgRolePermissionAttributes>[] = desiredMatrix().map(({ role, permission, scope }) => {
    const role_id = roleId.get(role);
    const permission_id = permissionId.get(permission);
    if (!role_id || !permission_id) throw new Error(`Missing role "${role}" or permission "${permission}"; seed them first`);
    return { role_id, permission_id, scope };
  });
  return syncLinks<OrgRolePermissionAttributes>(db.tenant.OrgRolePermission, links, ["role_id", "permission_id"], opts);
};
