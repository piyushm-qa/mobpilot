import { db } from "../models";

const { QueueLog } = db;

const findOneQueueLog = (args: any) => {
  return QueueLog.findOne({
    ...(args ? { ...args } : {}),
  });
};

const findAllQueueLog = (args: any) => {
  return QueueLog.findAll({
    ...(args ? { ...args } : {}),
  });
};

const createQueueLog = (args: any, otherArgs?: any) => {
  return QueueLog.create(
    {
      ...(args ? { ...args } : {}),
    },
    {
      ...(otherArgs ? { ...otherArgs } : {}),
    }
  );
};

const updateQueueLog = (data: any, args: any) => {
  return QueueLog.update(data, {
    ...(args ? { ...args } : {}),
  });
};

const queueLogFindAndCountAll = (data: any) => {
  return QueueLog.findAndCountAll({
    ...(data ? { ...data } : {}),
  });
};

export {
  findOneQueueLog,
  findAllQueueLog,
  createQueueLog,
  updateQueueLog,
  queueLogFindAndCountAll,
};