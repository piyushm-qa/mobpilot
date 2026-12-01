import { db } from "../models";

const { Membership } = db;

const findOneMembership = (args: any) => {
  return Membership.findOne({
    ...(args ? { ...args } : {}),
  });
};

const findAllMembership = (args: any) => {
  return Membership.findAll({
    ...(args ? { ...args } : {}),
  });
};

const createMembership = (args: any, otherArgs?: any) => {
  return Membership.create(args, {
    ...(otherArgs ? { ...otherArgs } : {}),
  });
};

const updateMembership = (data: any, args: any) => {
  return Membership.update(data, {
    ...(args ? { ...args } : {}),
  });
};

const membershipFindAndCountAll = (args: any) => {
  return Membership.findAndCountAll({
    ...(args ? { ...args } : {}),
  });
};

const countMembership = (args: any) => {
  return Membership.count({
    ...(args ? { ...args } : {}),
  });
};

export {
  findOneMembership,
  findAllMembership,
  createMembership,
  updateMembership,
  membershipFindAndCountAll,
  countMembership,
};
