import { db } from "../../models";
import { assertSchemaName, tenantModel } from "../../utils/tenantContext";
import { SeedResult } from "../helpers";
import { seedOrgModules } from "./orgModuleSeeder";
import { seedOrgPermissions } from "./orgPermissionSeeder";
import { seedOrgRoles } from "./orgRoleSeeder";
import { desiredMatrix, seedOrgRolePermissions } from "./orgRolePermissionSeeder";

/**
 * Seeds one organization schema in foreign-key order, in one transaction. Runs when the schema is
 * provisioned and from `npm run seed:tenant(s)`. Safe to repeat: a second run changes nothing.
 */
export const runTenantSeeders = async (schema: string): Promise<Record<string, SeedResult>> => {
  assertSchemaName(schema);
  return db.sequelize.transaction(async (transaction: any) => {
    const opts = { transaction, schema };
    return {
      modules: await seedOrgModules(opts),
      permissions: await seedOrgPermissions(opts),
      roles: await seedOrgRoles(opts),
      role_permissions: await seedOrgRolePermissions(opts),
    };
  });
};

/** Compares an organization's role matrix with the code. Returns the differences (empty = good). */
export const verifyTenantSeeds = async (schema: string): Promise<string[]> => {
  assertSchemaName(schema);
  const links = await tenantModel(db.tenant.OrgRolePermission, schema).findAll({
    include: [
      { model: tenantModel(db.tenant.OrgRole, schema), as: "role", attributes: ["key"] },
      { model: tenantModel(db.tenant.OrgPermission, schema), as: "permission", attributes: ["key"] },
    ],
  });
  const actual = new Map<string, string>(
    links.map((l: any) => [`${l.role.get("key")}|${l.permission.get("key")}`, l.get("scope")])
  );
  const problems: string[] = [];
  const wanted = desiredMatrix();
  for (const { role, permission, scope } of wanted) {
    const got = actual.get(`${role}|${permission}`);
    if (!got) problems.push(`${role} is missing ${permission}`);
    else if (got !== scope) problems.push(`${role} has ${permission} with scope ${got}, expected ${scope}`);
  }
  if (actual.size !== wanted.length) problems.push(`${actual.size} role permissions found, ${wanted.length} expected`);
  return problems;
};
