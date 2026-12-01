import { db } from "../models";

const { Permission } = db;

const findOnePermission = (args: any) => {
  return Permission.findOne({
    ...(args ? { ...args } : {}),
  });
};

const findAllPermission = (args: any) => {
  return Permission.findAll({
    ...(args ? { ...args } : {}),
  });
};

const createPermission = (args: any, otherArgs?: any) => {
  return Permission.create(
    {
      ...(args ? { ...args } : {}),
    },
    {
      ...(otherArgs ? { ...otherArgs } : {}),
    }
  );
};

const updatePermission = (data: any, args: any) => {
  return Permission.update(data, {
    ...(args ? { ...args } : {}),
  });
};

const permissionFindAndCountAll = (data: any) => {
  return Permission.findAndCountAll({
    ...(data ? { ...data } : {}),
  });
};

export {
  findOnePermission,
  findAllPermission,
  createPermission,
  updatePermission,
  permissionFindAndCountAll,
};