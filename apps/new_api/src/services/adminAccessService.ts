import { QueryTypes, Transaction } from "sequelize";
import { db } from "../models";

/**
 * Who may use the admin panel, and with which permissions.
 *
 * - Every active role counts (the old check read only the first role).
 * - A super admin always has every permission, whatever role management says.
 * - Roles, permissions and modules that are switched off or deleted grant nothing.
 */

export const ADMIN_ROLE_KEYS = ["super_admin", "admin"] as const;
export type AdminRoleKey = (typeof ADMIN_ROLE_KEYS)[number];

export interface AdminPrincipal {
  roles: string[];
  isSuperAdmin: boolean;
  /** `<module>.<action>` keys, e.g. user_management.create. */
  permissions: Set<string>;
}

/** Rank used by the "not someone above you" guards: higher may act on lower or equal. */
export const roleRank = (roles: string[]): number => {
  if (roles.includes("super_admin")) return 2;
  if (roles.includes("admin")) return 1;
  return 0;
};

/** The active roles and permissions of an account; roles is empty for an ordinary member. */
export const loadAdminPrincipal = async (userId: string, transaction?: Transaction): Promise<AdminPrincipal> => {
  const rows = (await db.sequelize.query(
    `SELECT r.key AS role_key, p.key AS permission_key
       FROM user_roles ur
       JOIN roles r ON r.id = ur.role_id AND r.deleted_at IS NULL AND r.is_active = true
       LEFT JOIN role_permissions rp ON rp.role_id = r.id
       LEFT JOIN permissions p ON p.id = rp.permission_id AND p.deleted_at IS NULL AND p.is_active = true
       LEFT JOIN modules m ON m.id = p.module_id AND m.deleted_at IS NULL AND m.is_active = true
      WHERE ur.user_id = :userId AND ur.deleted_at IS NULL
        AND (p.id IS NULL OR m.id IS NOT NULL)`,
    { replacements: { userId }, type: QueryTypes.SELECT, transaction }
  )) as Array<{ role_key: string; permission_key: string | null }>;

  const roles = [...new Set(rows.map((r) => r.role_key))];
  const isSuperAdmin = roles.includes("super_admin");
  const permissions = new Set<string>();
  if (isSuperAdmin) {
    const all = (await db.sequelize.query(
      `SELECT p.key FROM permissions p JOIN modules m ON m.id = p.module_id
        WHERE p.deleted_at IS NULL AND m.deleted_at IS NULL`,
      { type: QueryTypes.SELECT, transaction }
    )) as Array<{ key: string }>;
    all.forEach((p) => permissions.add(p.key));
  } else {
    rows.forEach((r) => r.permission_key && permissions.add(r.permission_key));
  }
  return { roles, isSuperAdmin, permissions };
};

/** True when the account holds an active admin or super admin role. */
export const isAdmin = (principal: AdminPrincipal) => principal.roles.some((r) => (ADMIN_ROLE_KEYS as readonly string[]).includes(r));

/** Whether the principal may do every action listed on the module. */
export const hasPermissions = (principal: AdminPrincipal, moduleKey: string, actions: string[]) =>
  principal.isSuperAdmin || actions.every((action) => principal.permissions.has(`${moduleKey}.${action}`));
