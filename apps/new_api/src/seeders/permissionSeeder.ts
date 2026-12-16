import { db } from "../models";
import type { PermissionAttributes } from "../models/Permission";
import { SeedOptions, upsertByKey } from "./helpers";

const crud = (moduleKey: string, label: string) => [
  { key: `${moduleKey}.create`, name: `Create ${label}`, description: `Create ${label.toLowerCase()}`, module_key: moduleKey },
  { key: `${moduleKey}.read`, name: `Read ${label}`, description: `View ${label.toLowerCase()}`, module_key: moduleKey },
  { key: `${moduleKey}.update`, name: `Update ${label}`, description: `Edit ${label.toLowerCase()}`, module_key: moduleKey },
  { key: `${moduleKey}.delete`, name: `Delete ${label}`, description: `Delete ${label.toLowerCase()}`, module_key: moduleKey },
];

/**
 * Admin-panel permissions, keyed `<module>.<action>` as checkPermissions() expects.
 * Platform-owned reference data: upserted on `key`.
 */
export const permissions = [...crud("user_management", "Users"), ...crud("role_management", "Roles"), ...crud("releases", "Releases")];

export const seedPermissions = async (opts: SeedOptions) => {
  const moduleKeys = [...new Set(permissions.map((p) => p.module_key))];
  const rows = await db.Module.findAll({
    where: { key: moduleKeys },
    attributes: ["id", "key"],
    transaction: opts.transaction,
  });
  const moduleIdByKey = new Map<string, string>(rows.map((m: any) => [m.get("key"), m.get("id")]));
  const permissionRows: Partial<PermissionAttributes>[] = permissions.map(({ module_key, ...permission }) => {
    const moduleId = moduleIdByKey.get(module_key);
    if (!moduleId) throw new Error(`Module "${module_key}" is missing; seed modules first`);
    return { ...permission, module_id: moduleId as any, is_active: true };
  });
  return upsertByKey<PermissionAttributes>(db.Permission, permissionRows, "key", opts);
};
