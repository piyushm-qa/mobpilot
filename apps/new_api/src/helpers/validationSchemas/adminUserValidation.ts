import Joi from "joi";
import { USER_STATUSES } from "../../services/adminUserService";

/**
 * Admin panel people (routes/adminUsers.ts). Unknown fields are rejected. Only the first name and
 * the email are required; the rest may be left empty ("" or null clears a field).
 */

const email = Joi.string().trim().min(3).max(254).email({ tlds: { allow: false } }).messages({
  "string.email": "Enter a valid email address",
  "string.empty": "Email is required",
  "any.required": "Email is required",
});
const firstName = Joi.string().trim().min(1).max(100).messages({
  "string.empty": "First name is required",
  "any.required": "First name is required",
});
const optionalText = (max: number) => Joi.string().trim().max(max).allow("", null);
const phone = Joi.string()
  .trim()
  .max(32)
  .pattern(/^[0-9+()\-.\s]{3,32}$/)
  .allow("", null)
  .messages({ "string.pattern.base": "Use digits, spaces and + ( ) - only" });

export const UserUuidSchema = Joi.object({
  uuid: Joi.string().guid({ version: ["uuidv4"] }).required().messages({ "string.guid": "Unknown person" }),
});

export const ListUsersQuerySchema = Joi.object({
  page: Joi.number().integer().min(1).max(10000).default(1),
  limit: Joi.number().integer().min(1).max(100).default(25),
  search: Joi.string().trim().max(100).allow("").default(""),
  status: Joi.string().valid(...USER_STATUSES).optional(),
});

export const AddUserSchema = Joi.object({
  first_name: firstName.required(),
  last_name: optionalText(100),
  email: email.required(),
  phone,
  team: optionalText(80),
  job_title: optionalText(80),
});

export const EditUserSchema = Joi.object({
  first_name: firstName,
  last_name: optionalText(100),
  email,
  phone,
  team: optionalText(80),
  job_title: optionalText(80),
}).min(1);

export const DesktopAccessSchema = Joi.object({ enabled: Joi.boolean().strict().required() });

export const DisabledSchema = Joi.object({ disabled: Joi.boolean().strict().required() });
