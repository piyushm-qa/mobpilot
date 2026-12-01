import { db } from "../models";

const { User } = db;

const findOneUser = (args: any) => {
  return User.findOne({
    ...(args ? { ...args } : {}),
  });
};

const findAllUser = (args: any) => {
  return User.findAll({
    ...(args ? { ...args } : {}),
  });
};

const createUser = (args: any, otherArgs?: any) => {
  return User.create(
    {
      ...(args ? { ...args } : {}),
    },
    {
      ...(otherArgs ? { ...otherArgs } : {}),
    }
  );
};

const updateUser = (data: any, args: any) => {
  return User.update(data, {
    ...(args ? { ...args } : {}),
  });
};

const userFindAndCountAll = (data: any) => {
  return User.findAndCountAll({
    ...(data ? { ...data } : {}),
  });
};

export {
  findOneUser,
  findAllUser,
  createUser,
  updateUser,
  userFindAndCountAll,
};
