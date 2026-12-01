import { db } from "../../models";
import { tenantModel } from "../../utils/tenantContext";

// Append-only table: deliberately no update function.
/**
 * OrgAuditLog in one organization schema. Every function takes the schema (org_<id>) first; it comes
 * from resolveTenant() or the provisioning job, never from the request.
 */
const bound = (schema: string) => tenantModel(db.tenant.OrgAuditLog, schema);

const findOneOrgAuditLog = (schema: string, args: any) => {
  return bound(schema).findOne({
    ...(args ? { ...args } : {}),
  });
};

const findAllOrgAuditLog = (schema: string, args: any) => {
  return bound(schema).findAll({
    ...(args ? { ...args } : {}),
  });
};

const createOrgAuditLog = (schema: string, args: any, otherArgs?: any) => {
  return bound(schema).create(args, {
    ...(otherArgs ? { ...otherArgs } : {}),
  });
};

const countOrgAuditLog = (schema: string, args: any) => {
  return bound(schema).count({
    ...(args ? { ...args } : {}),
  });
};

export {
  findOneOrgAuditLog,
  findAllOrgAuditLog,
  createOrgAuditLog,
  countOrgAuditLog,
};
