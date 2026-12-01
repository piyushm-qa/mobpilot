import { db } from "../models";

const { File } = db;

const findOneFile = (args: any) => {
  return File.findOne({
    ...(args ? { ...args } : {}),
  });
};

const findAllFile = (args: any) => {
  return File.findAll({
    ...(args ? { ...args } : {}),
  });
};

const createFile = (args: any, otherArgs?: any) => {
  return File.create(
    {
      ...(args ? { ...args } : {}),
    },
    {
      ...(otherArgs ? { ...otherArgs } : {}),
    }
  );
};

const updateFile = (data: any, args: any) => {
  return File.update(data, {
    ...(args ? { ...args } : {}),
  });
};

const fileFindAndCountAll = (data: any) => {
  return File.findAndCountAll({
    ...(data ? { ...data } : {}),
  });
};

export {
  findOneFile,
  findAllFile,
  createFile,
  updateFile,
  fileFindAndCountAll,
};