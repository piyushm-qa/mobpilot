import { db } from "../models";

const { AppRelease } = db;

const findOneAppRelease = (args: any) => AppRelease.findOne({ ...(args ? { ...args } : {}) });

const findAllAppRelease = (args: any) => AppRelease.findAll({ ...(args ? { ...args } : {}) });

const createAppRelease = (args: any, otherArgs?: any) => AppRelease.create(args, { ...(otherArgs ? { ...otherArgs } : {}) });

const updateAppRelease = (data: any, args: any) => AppRelease.update(data, { ...(args ? { ...args } : {}) });

export { findOneAppRelease, findAllAppRelease, createAppRelease, updateAppRelease };
