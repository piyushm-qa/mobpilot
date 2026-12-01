import { db } from "../../models";
import { tenantModel } from "../../utils/tenantContext";

/**
 * OrgRole in one organization schema. Every function takes the schema (org_<id>) first; it comes
 * from resolveTenant() or the provisioning job, never from the request.
 */
const bound = (schema: string) => tenantModel(db.tenant.OrgRole, schema);

const findOneOrgRole = (schema: string, args: any) => {
  return bound(schema).findOne({
    ...(args ? { ...args } : {}),
  });
};

const findAllOrgRole = (schema: string, args: any) => {
  return bound(schema).findAll({
    ...(args ? { ...args } : {}),
  });
};

const createOrgRole = (schema: string, args: any, otherArgs?: any) => {
  return bound(schema).create(args, {
    ...(otherArgs ? { ...otherArgs } : {}),
  });
};

const updateOrgRole = (schema: string, data: any, args: any) => {
  return bound(schema).update(data, {
    ...(args ? { ...args } : {}),
  });
};

const countOrgRole = (schema: string, args: any) => {
  return bound(schema).count({
    ...(args ? { ...args } : {}),
  });
};

export {
  findOneOrgRole,
  findAllOrgRole,
  createOrgRole,
  updateOrgRole,
  countOrgRole,
};
