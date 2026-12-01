const { db } = require("../models");
import { UpdateQueueLogHistoryType } from "../types/queueLogHistory";

const { QueueLog } = db;
const findOneQueueLogHistory = (args: any) => {
  return QueueLog.findOne({
    ...(args ? { ...args } : {}),
  });
};

const findAllQueueLogHistory = (args: any) => {
  return QueueLog.findAll({
    ...(args ? { ...args } : {}),
  });
};

const createQueueLogHistory = (args: any) => {
  return QueueLog.create({
    ...(args ? { ...args } : {}),
  });
};

const updateQueueLogHistory = (data: UpdateQueueLogHistoryType, args: any) => {
  return QueueLog.update(data, {
    ...(args ? { ...args } : {}),
  });
};

export {
  findOneQueueLogHistory,
  findAllQueueLogHistory,
  createQueueLogHistory,
  updateQueueLogHistory,
};
