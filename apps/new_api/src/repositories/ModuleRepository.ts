import { db } from "../models";

const { Module } = db;

const findOneModule = (args: any) => {
  return Module.findOne({
    ...(args ? { ...args } : {}),
  });
};

const findAllModule = (args: any) => {
  return Module.findAll({
    ...(args ? { ...args } : {}),
  });
};

const createModule = (args: any, otherArgs?: any) => {
  return Module.create(
    {
      ...(args ? { ...args } : {}),
    },
    {
      ...(otherArgs ? { ...otherArgs } : {}),
    }
  );
};

const updateModule = (data: any, args: any) => {
  return Module.update(data, {
    ...(args ? { ...args } : {}),
  });
};

const moduleFindAndCountAll = (data: any) => {
  return Module.findAndCountAll({
    ...(data ? { ...data } : {}),
  });
};

export {
  findOneModule,
  findAllModule,
  createModule,
  updateModule,
  moduleFindAndCountAll,
};