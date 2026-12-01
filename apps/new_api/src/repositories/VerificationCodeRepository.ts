import { db } from "../models";

const { VerificationCode } = db;

const findOneVerificationCode = (args: any) => {
  return VerificationCode.findOne({
    ...(args ? { ...args } : {}),
  });
};

const findAllVerificationCode = (args: any) => {
  return VerificationCode.findAll({
    ...(args ? { ...args } : {}),
  });
};

const countAllVerificationCode = (args: any) => {
  return VerificationCode.count({
    ...(args ? { ...args } : {}),
  });
};

const createVerificationCode = (args: any, otherArgs?: any) => {
  return VerificationCode.create(
    {
      ...(args ? { ...args } : {}),
    },
    {
      ...(otherArgs ? { ...otherArgs } : {}),
    }
  );
};

const updateVerificationCode = (data: any, args: any) => {
  return VerificationCode.update(data, {
    ...(args ? { ...args } : {}),
  });
};

const verificationCodeFindAndCountAll = (data: any) => {
  return VerificationCode.findAndCountAll({
    ...(data ? { ...data } : {}),
  });
};

export {
  findOneVerificationCode,
  findAllVerificationCode,
  createVerificationCode,
  updateVerificationCode,
  verificationCodeFindAndCountAll,
  countAllVerificationCode,
};
