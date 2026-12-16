import { db } from "../models";
import type { ModuleAttributes } from "../models/Module";
import { SeedOptions, upsertByKey } from "./helpers";

/**
 * Admin-panel modules (platform RBAC for MobPilot staff). The keys are the ones used by
 * checkPermissions() in src/routes. Platform-owned reference data: upserted on `key`.
 */
export const modules: Partial<ModuleAttributes>[] = [
  {
    key: "user_management",
    name: "User Management",
    description: "User account creation, modification, and management",
    module_order: 1,
    is_active: true,
  },
  {
    key: "role_management",
    name: "Role Management",
    description: "Role and permission management system",
    module_order: 2,
    is_active: true,
  },
  {
    key: "releases",
    name: "Releases",
    description: "Desktop app installers and the updates people see",
    module_order: 3,
    is_active: true,
  },
];

export const seedModules = (opts: SeedOptions) => upsertByKey<ModuleAttributes>(db.Module, modules, "key", opts);
