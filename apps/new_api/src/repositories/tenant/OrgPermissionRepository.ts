import { db } from "../../models";
import { tenantModel } from "../../utils/tenantContext";

/**
 * OrgPermission in one organization schema. Every function takes the schema (org_<id>) first; it comes
 * from resolveTenant() or the provisioning job, never from the request.
 */
const bound = (schema: string) => tenantModel(db.tenant.OrgPermission, schema);

const findOneOrgPermission = (schema: string, args: any) => {
  return bound(schema).findOne({
    ...(args ? { ...args } : {}),
  });
};

const findAllOrgPermission = (schema: string, args: any) => {
  return bound(schema).findAll({
    ...(args ? { ...args } : {}),
  });
};

const createOrgPermission = (schema: string, args: any, otherArgs?: any) => {
  return bound(schema).create(args, {
    ...(otherArgs ? { ...otherArgs } : {}),
  });
};

const updateOrgPermission = (schema: string, data: any, args: any) => {
  return bound(schema).update(data, {
    ...(args ? { ...args } : {}),
  });
};

const countOrgPermission = (schema: string, args: any) => {
  return bound(schema).count({
    ...(args ? { ...args } : {}),
  });
};

export {
  findOneOrgPermission,
  findAllOrgPermission,
  createOrgPermission,
  updateOrgPermission,
  countOrgPermission,
};
