import { db } from "../../models";
import type { OrgPermissionAttributes } from "../../models/tenant/OrgPermission";
import { tenantModel } from "../../utils/tenantContext";
import { SeedOptions, upsertByKey } from "../helpers";
import { ORG_PERMISSIONS } from "./orgRbacMatrix";

/** Organization permissions (docs/SaaS/03 §5). Platform-owned: upserted on `key`. */
export const seedOrgPermissions = async (opts: SeedOptions) => {
  const modules = await tenantModel(db.tenant.OrgModule, opts.schema!).findAll({
    attributes: ["id", "key"],
    transaction: opts.transaction,
  });
  const moduleId = new Map<string, string>(modules.map((m: any) => [m.get("key"), m.get("id")]));
  const rows: Partial<OrgPermissionAttributes>[] = ORG_PERMISSIONS.map((p) => {
    const module_id = moduleId.get(p.module);
    if (!module_id) throw new Error(`Organization module "${p.module}" is missing; seed modules first`);
    return { key: p.key, name: p.name, module_id, is_active: true };
  });
  return upsertByKey<OrgPermissionAttributes>(db.tenant.OrgPermission, rows, "key", opts);
};
