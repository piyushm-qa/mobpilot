import { db } from "../models";

const { EmailToken } = db;

const findOneEmailToken = (args: any) => {
  return EmailToken.findOne({
    ...(args ? { ...args } : {}),
  });
};

const findAllEmailToken = (args: any) => {
  return EmailToken.findAll({
    ...(args ? { ...args } : {}),
  });
};

const createEmailToken = (args: any, otherArgs?: any) => {
  return EmailToken.create(args, {
    ...(otherArgs ? { ...otherArgs } : {}),
  });
};

const updateEmailToken = (data: any, args: any) => {
  return EmailToken.update(data, {
    ...(args ? { ...args } : {}),
  });
};

const emailTokenFindAndCountAll = (args: any) => {
  return EmailToken.findAndCountAll({
    ...(args ? { ...args } : {}),
  });
};

export {
  findOneEmailToken,
  findAllEmailToken,
  createEmailToken,
  updateEmailToken,
  emailTokenFindAndCountAll,
};
