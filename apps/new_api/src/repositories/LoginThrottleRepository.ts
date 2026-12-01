import { db } from "../models";

const { LoginThrottle } = db;

const findOneLoginThrottle = (args: any) => {
  return LoginThrottle.findOne({
    ...(args ? { ...args } : {}),
  });
};

const findAllLoginThrottle = (args: any) => {
  return LoginThrottle.findAll({
    ...(args ? { ...args } : {}),
  });
};

const createLoginThrottle = (args: any, otherArgs?: any) => {
  return LoginThrottle.create(args, {
    ...(otherArgs ? { ...otherArgs } : {}),
  });
};

const updateLoginThrottle = (data: any, args: any) => {
  return LoginThrottle.update(data, {
    ...(args ? { ...args } : {}),
  });
};

const loginThrottleFindAndCountAll = (args: any) => {
  return LoginThrottle.findAndCountAll({
    ...(args ? { ...args } : {}),
  });
};

const destroyLoginThrottle = (args: any) => {
  return LoginThrottle.destroy({
    ...(args ? { ...args } : {}),
  });
};

const upsertLoginThrottle = (data: any, args?: any) => {
  return LoginThrottle.upsert(data, {
    ...(args ? { ...args } : {}),
  });
};

export {
  findOneLoginThrottle,
  findAllLoginThrottle,
  createLoginThrottle,
  updateLoginThrottle,
  loginThrottleFindAndCountAll,
  destroyLoginThrottle,
  upsertLoginThrottle,
};
