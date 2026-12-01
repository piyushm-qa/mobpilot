// Append-only table: there is deliberately no update function (and the app role has no UPDATE grant).
import { db } from "../models";

const { AuditLog } = db;

const findOneAuditLog = (args: any) => {
  return AuditLog.findOne({
    ...(args ? { ...args } : {}),
  });
};

const findAllAuditLog = (args: any) => {
  return AuditLog.findAll({
    ...(args ? { ...args } : {}),
  });
};

const createAuditLog = (args: any, otherArgs?: any) => {
  return AuditLog.create(args, {
    ...(otherArgs ? { ...otherArgs } : {}),
  });
};

const auditLogFindAndCountAll = (args: any) => {
  return AuditLog.findAndCountAll({
    ...(args ? { ...args } : {}),
  });
};

export {
  findOneAuditLog,
  findAllAuditLog,
  createAuditLog,
  auditLogFindAndCountAll,
};
