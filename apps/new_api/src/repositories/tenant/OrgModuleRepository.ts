import { db } from "../../models";
import { tenantModel } from "../../utils/tenantContext";

/**
 * OrgModule in one organization schema. Every function takes the schema (org_<id>) first; it comes
 * from resolveTenant() or the provisioning job, never from the request.
 */
const bound = (schema: string) => tenantModel(db.tenant.OrgModule, schema);

const findOneOrgModule = (schema: string, args: any) => {
  return bound(schema).findOne({
    ...(args ? { ...args } : {}),
  });
};

const findAllOrgModule = (schema: string, args: any) => {
  return bound(schema).findAll({
    ...(args ? { ...args } : {}),
  });
};

const createOrgModule = (schema: string, args: any, otherArgs?: any) => {
  return bound(schema).create(args, {
    ...(otherArgs ? { ...otherArgs } : {}),
  });
};

const updateOrgModule = (schema: string, data: any, args: any) => {
  return bound(schema).update(data, {
    ...(args ? { ...args } : {}),
  });
};

const countOrgModule = (schema: string, args: any) => {
  return bound(schema).count({
    ...(args ? { ...args } : {}),
  });
};

export {
  findOneOrgModule,
  findAllOrgModule,
  createOrgModule,
  updateOrgModule,
  countOrgModule,
};
