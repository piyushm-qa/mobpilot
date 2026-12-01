import { db } from "../models";
import type { RoleAttributes } from "../models/Role";
import { SeedOptions, seedIfMissing } from "./helpers";

/**
 * Platform roles. `user` is given to every MobPilot account at sign-up; `admin` and `super_admin`
 * are MobPilot staff (admin panel). Admins can edit roles in role management, so these rows are
 * created when missing and never overwritten.
 */
export const roles: Partial<RoleAttributes>[] = [
  { key: "super_admin", name: "Super Admin", description: "Full system access with all permissions", is_active: true },
  { key: "admin", name: "Admin", description: "Administrative access with most permissions", is_active: true },
  { key: "user", name: "User", description: "MobPilot account (organization access comes from memberships)", is_active: true },
];

export const seedRoles = (opts: SeedOptions) => seedIfMissing<RoleAttributes>(db.Role, roles, "key", opts);
