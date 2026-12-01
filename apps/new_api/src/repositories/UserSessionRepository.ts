import { db } from "../models";

const { UserSession } = db;

const findOneUserSession = (args: any) => {
  return UserSession.findOne({
    ...(args ? { ...args } : {}),
  });
};

const findAllUserSession = (args: any) => {
  return UserSession.findAll({
    ...(args ? { ...args } : {}),
  });
};

const createUserSession = (args: any, otherArgs?: any) => {
  return UserSession.create(args, {
    ...(otherArgs ? { ...otherArgs } : {}),
  });
};

const updateUserSession = (data: any, args: any) => {
  return UserSession.update(data, {
    ...(args ? { ...args } : {}),
  });
};

const userSessionFindAndCountAll = (args: any) => {
  return UserSession.findAndCountAll({
    ...(args ? { ...args } : {}),
  });
};

const countUserSession = (args: any) => {
  return UserSession.count({
    ...(args ? { ...args } : {}),
  });
};

export {
  findOneUserSession,
  findAllUserSession,
  createUserSession,
  updateUserSession,
  userSessionFindAndCountAll,
  countUserSession,
};
