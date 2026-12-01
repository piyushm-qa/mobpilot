import { db } from "../../models";
import { tenantModel } from "../../utils/tenantContext";

/**
 * OrgRolePermission in one organization schema. Every function takes the schema (org_<id>) first; it comes
 * from resolveTenant() or the provisioning job, never from the request.
 */
const bound = (schema: string) => tenantModel(db.tenant.OrgRolePermission, schema);

const findOneOrgRolePermission = (schema: string, args: any) => {
  return bound(schema).findOne({
    ...(args ? { ...args } : {}),
  });
};

const findAllOrgRolePermission = (schema: string, args: any) => {
  return bound(schema).findAll({
    ...(args ? { ...args } : {}),
  });
};

const createOrgRolePermission = (schema: string, args: any, otherArgs?: any) => {
  return bound(schema).create(args, {
    ...(otherArgs ? { ...otherArgs } : {}),
  });
};

const updateOrgRolePermission = (schema: string, data: any, args: any) => {
  return bound(schema).update(data, {
    ...(args ? { ...args } : {}),
  });
};

const countOrgRolePermission = (schema: string, args: any) => {
  return bound(schema).count({
    ...(args ? { ...args } : {}),
  });
};

export {
  findOneOrgRolePermission,
  findAllOrgRolePermission,
  createOrgRolePermission,
  updateOrgRolePermission,
  countOrgRolePermission,
};
