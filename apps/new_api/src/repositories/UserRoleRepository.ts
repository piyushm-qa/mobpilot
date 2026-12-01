import { db } from "../models";

const { UserRole } = db;

const findOneUserRole = (args: any) => {
  return UserRole.findOne({
    ...(args ? { ...args } : {}),
  });
};

const findAllUserRole = (args: any) => {
  return UserRole.findAll({
    ...(args ? { ...args } : {}),
  });
};

const createUserRole = (args: any, otherArgs?: any) => {
  return UserRole.create(
    {
      ...(args ? { ...args } : {}),
    },
    {
      ...(otherArgs ? { ...otherArgs } : {}),
    }
  );
};

const updateUserRole = (data: any, args: any) => {
  return UserRole.update(data, {
    ...(args ? { ...args } : {}),
  });
};

const userRoleFindAndCountAll = (data: any) => {
  return UserRole.findAndCountAll({
    ...(data ? { ...data } : {}),
  });
};

export {
  findOneUserRole,
  findAllUserRole,
  createUserRole,
  updateUserRole,
  userRoleFindAndCountAll,
};