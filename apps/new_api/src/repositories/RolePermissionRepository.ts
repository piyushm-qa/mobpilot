import { db } from "../models";

const { RolePermission } = db;

const findOneRolePermission = (args: any) => {
  return RolePermission.findOne({
    ...(args ? { ...args } : {}),
  });
};

const findAllRolePermission = (args: any) => {
  return RolePermission.findAll({
    ...(args ? { ...args } : {}),
  });
};

const createRolePermission = (args: any, otherArgs?: any) => {
  return RolePermission.create(
    {
      ...(args ? { ...args } : {}),
    },
    {
      ...(otherArgs ? { ...otherArgs } : {}),
    }
  );
};

const updateRolePermission = (data: any, args: any) => {
  return RolePermission.update(data, {
    ...(args ? { ...args } : {}),
  });
};

const rolePermissionFindAndCountAll = (data: any) => {
  return RolePermission.findAndCountAll({
    ...(data ? { ...data } : {}),
  });
};

export {
  findOneRolePermission,
  findAllRolePermission,
  createRolePermission,
  updateRolePermission,
  rolePermissionFindAndCountAll,
};