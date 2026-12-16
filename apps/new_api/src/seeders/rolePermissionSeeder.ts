import { db } from "../models";
import type { RolePermissionAttributes } from "../models/RolePermission";
import { SeedOptions, seedIfMissing } from "./helpers";
import { permissions } from "./permissionSeeder";

const allPermissionKeys = permissions.map((p) => p.key);

/**
 * Default permissions of the platform roles. Admins can change them in role management, so:
 * - a role with no permissions at all (a fresh install) gets its defaults;
 * - otherwise only permissions that this run created are added, so a permission an admin took
 *   away is not given back on the next deploy;
 * - super_admin always gets every permission (it has them all in the checks anyway).
 * Links are never removed here.
 */
export const rolePermissionMappings: Record<string, string[]> = {
  super_admin: allPermissionKeys,
  admin: allPermissionKeys,
  user: [],
};

export const seedRolePermissions = async (opts: SeedOptions, newPermissionKeys: Set<string> = new Set()) => {
  const roleRows = await db.Role.findAll({
    where: { key: Object.keys(rolePermissionMappings) },
    attributes: ["id", "key"],
    transaction: opts.transaction,
  });
  const permissionRows = await db.Permission.findAll({
    where: { key: allPermissionKeys },
    attributes: ["id", "key"],
    transaction: opts.transaction,
  });
  const roleId = new Map<string, string>(roleRows.map((r: any) => [r.get("key"), r.get("id")]));
  const permissionId = new Map<string, string>(permissionRows.map((p: any) => [p.get("key"), p.get("id")]));

  const links: Partial<RolePermissionAttributes>[] = [];
  for (const [roleKey, keys] of Object.entries(rolePermissionMappings)) {
    const role_id = roleId.get(roleKey);
    if (!role_id) continue; // an admin deleted this role: respect that
    const hasAny = (await db.RolePermission.count({ where: { role_id }, transaction: opts.transaction })) > 0;
    const wanted = roleKey === "super_admin" || !hasAny ? keys : keys.filter((k) => newPermissionKeys.has(k));
    for (const key of wanted) {
      const permission_id = permissionId.get(key);
      if (!permission_id) throw new Error(`Permission "${key}" is missing; seed permissions first`);
      links.push({ role_id: role_id as any, permission_id: permission_id as any });
    }
  }
  return seedIfMissing<RolePermissionAttributes>(db.RolePermission, links, ["role_id", "permission_id"], opts);
};
