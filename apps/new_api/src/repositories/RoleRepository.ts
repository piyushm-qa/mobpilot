import { db } from "../models";

const { Role } = db;

const findOneRole = (args: any) => {
  return Role.findOne({
    ...(args ? { ...args } : {}),
  });
};

const findAllRole = (args: any) => {
  return Role.findAll({
    ...(args ? { ...args } : {}),
  });
};

const createRole = (args: any, otherArgs?: any) => {
  return Role.create(
    {
      ...(args ? { ...args } : {}),
    },
    {
      ...(otherArgs ? { ...otherArgs } : {}),
    }
  );
};

const updateRole = (data: any, args: any) => {
  return Role.update(data, {
    ...(args ? { ...args } : {}),
  });
};

const roleFindAndCountAll = (data: any) => {
  return Role.findAndCountAll({
    ...(data ? { ...data } : {}),
  });
};

export {
  findOneRole,
  findAllRole,
  createRole,
  updateRole,
  roleFindAndCountAll,
};
