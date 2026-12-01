import { db } from "../../models";
import type { OrgRoleAttributes } from "../../models/tenant/OrgRole";
import { SeedOptions, upsertByKey } from "../helpers";
import { ORG_ROLES } from "./orgRbacMatrix";

/**
 * The five system roles of an organization. Platform-owned while organizations cannot edit them,
 * so they are upserted on `key`. When custom roles arrive, custom rows have is_system = false and
 * are never touched here.
 */
export const seedOrgRoles = (opts: SeedOptions) =>
  upsertByKey<OrgRoleAttributes>(
    db.tenant.OrgRole,
    ORG_ROLES.map((r) => ({ ...r, is_system: true, is_active: true })),
    "key",
    opts
  );
