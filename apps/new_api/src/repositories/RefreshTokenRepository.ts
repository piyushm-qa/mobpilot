import { db } from "../models";

const { RefreshToken } = db;

const findOneRefreshToken = (args: any) => {
  return RefreshToken.findOne({
    ...(args ? { ...args } : {}),
  });
};

const findAllRefreshToken = (args: any) => {
  return RefreshToken.findAll({
    ...(args ? { ...args } : {}),
  });
};

const createRefreshToken = (args: any, otherArgs?: any) => {
  return RefreshToken.create(args, {
    ...(otherArgs ? { ...otherArgs } : {}),
  });
};

const updateRefreshToken = (data: any, args: any) => {
  return RefreshToken.update(data, {
    ...(args ? { ...args } : {}),
  });
};

const refreshTokenFindAndCountAll = (args: any) => {
  return RefreshToken.findAndCountAll({
    ...(args ? { ...args } : {}),
  });
};

export {
  findOneRefreshToken,
  findAllRefreshToken,
  createRefreshToken,
  updateRefreshToken,
  refreshTokenFindAndCountAll,
};
