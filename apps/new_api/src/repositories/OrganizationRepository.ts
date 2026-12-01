import { db } from "../models";

const { Organization } = db;

const findOneOrganization = (args: any) => {
  return Organization.findOne({
    ...(args ? { ...args } : {}),
  });
};

const findAllOrganization = (args: any) => {
  return Organization.findAll({
    ...(args ? { ...args } : {}),
  });
};

const createOrganization = (args: any, otherArgs?: any) => {
  return Organization.create(args, {
    ...(otherArgs ? { ...otherArgs } : {}),
  });
};

const updateOrganization = (data: any, args: any) => {
  return Organization.update(data, {
    ...(args ? { ...args } : {}),
  });
};

const organizationFindAndCountAll = (args: any) => {
  return Organization.findAndCountAll({
    ...(args ? { ...args } : {}),
  });
};

const countOrganization = (args: any) => {
  return Organization.count({
    ...(args ? { ...args } : {}),
  });
};

export {
  findOneOrganization,
  findAllOrganization,
  createOrganization,
  updateOrganization,
  organizationFindAndCountAll,
  countOrganization,
};
