import { type Db, sql } from "../lib/db.ts";

/**
 * Who may use the admin panel, and with which permissions.
 *
 * - Every active role counts.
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
export const loadAdminPrincipal = async (userId: string, t: Db = sql): Promise<AdminPrincipal> => {
  const rows = await t`
    select r.key as role_key, p.key as permission_key
      from user_roles ur
      join roles r on r.id = ur.role_id and r.deleted_at is null and r.is_active = true
      left join role_permissions rp on rp.role_id = r.id
      left join permissions p on p.id = rp.permission_id and p.deleted_at is null and p.is_active = true
      left join modules m on m.id = p.module_id and m.deleted_at is null and m.is_active = true
     where ur.user_id = ${userId} and ur.deleted_at is null
       and (p.id is null or m.id is not null)`;

  const roles = [...new Set<string>(rows.map((r: { role_key: string }) => r.role_key))];
  const isSuperAdmin = roles.includes("super_admin");
  const permissions = new Set<string>();
  if (isSuperAdmin) {
    const all = await t`
      select p.key from permissions p join modules m on m.id = p.module_id
       where p.deleted_at is null and m.deleted_at is null`;
    all.forEach((p: { key: string }) => permissions.add(p.key));
  } else {
    rows.forEach((r: { permission_key: string | null }) => r.permission_key && permissions.add(r.permission_key));
  }
  return { roles, isSuperAdmin, permissions };
};

/** True when the account holds an active admin or super admin role. */
export const isAdmin = (principal: AdminPrincipal) =>
  principal.roles.some((r) => (ADMIN_ROLE_KEYS as readonly string[]).includes(r));

/** Whether the principal may do every action listed on the module. */
export const hasPermissions = (principal: AdminPrincipal, moduleKey: string, actions: string[]) =>
  principal.isSuperAdmin || actions.every((action) => principal.permissions.has(`${moduleKey}.${action}`));
