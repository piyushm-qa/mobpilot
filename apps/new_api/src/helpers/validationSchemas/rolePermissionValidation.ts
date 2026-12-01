import Joi from "joi";

export const GetRolesQuerySchema = Joi.object({
  page: Joi.number().integer().min(1).max(10000).optional().default(1),
  limit: Joi.number().integer().min(1).max(100).optional().default(10),
  search: Joi.string().trim().max(255).optional().allow("").default(""),
  sortBy: Joi.string()
    .valid("name", "description", "key", "is_active", "created_at")
    .optional()
    .default("created_at"),
  sortOrder: Joi.string()
    .valid("ASC", "DESC", "asc", "desc")
    .optional()
    .default("DESC"),
}).options({ allowUnknown: false });

export const CreateRoleSchema = Joi.object({
  name: Joi.string().trim().min(2).max(120).required().messages({
    "string.base": "Role name must be a string",
    "string.empty": "Role name cannot be empty",
    "string.min": "Role name must be at least 2 characters long",
    "string.max": "Role name cannot exceed 120 characters",
    "any.required": "Role name is required",
  }),
  description: Joi.string().trim().min(2).required().messages({
    "string.base": "Role description must be a string",
    "string.empty": "Role description cannot be empty",
    "string.min": "Role description must be at least 2 characters long",
    "any.required": "Role description is required",
  }),
  key: Joi.string().trim().min(2).max(150).required().messages({
    "string.base": "Role key must be a string",
    "string.empty": "Role key cannot be empty",
    "string.min": "Role key must be at least 2 characters long",
    "string.max": "Role key cannot exceed 150 characters",
    "any.required": "Role key is required",
  }),
  permissions: Joi.array()
    .items(Joi.number().integer().positive())
    .required()
    .messages({
      "array.base": "Permissions must be an array",
      "number.base": "Each permission must be a number",
      "number.integer": "Each permission must be a whole number",
      "number.positive": "Invalid permission id",
      "any.required": "Permissions field is required",
    }),
}).options({ allowUnknown: false });

export const UpdateRoleSchema = Joi.object({
  name: Joi.string().trim().min(2).max(120).required().messages({
    "string.base": "Role name must be a string",
    "string.empty": "Role name cannot be empty",
    "string.min": "Role name must be at least 2 characters long",
    "string.max": "Role name cannot exceed 120 characters",
    "any.required": "Role name is required",
  }),
  description: Joi.string().trim().min(2).required().messages({
    "string.base": "Role description must be a string",
    "string.empty": "Role description cannot be empty",
    "string.min": "Role description must be at least 2 characters long",
    "any.required": "Role description is required",
  }),
  permissions: Joi.array()
    .items(Joi.number().integer().positive())
    .required()
    .messages({
      "array.base": "Permissions must be an array",
      "number.base": "Each permission must be a number",
      "number.integer": "Each permission must be a whole number",
      "number.positive": "Invalid permission id",
      "any.required": "Permissions field is required",
    }),
}).options({ allowUnknown: false });

export const RoleByIdSchema = Joi.object({
  roleId: Joi.number().integer().positive().required().messages({
    "number.base": "Role ID must be a number",
    "number.integer": "Role ID must be an integer",
    "number.positive": "Role ID must be positive",
    "any.required": "Role ID is required",
  }),
}).options({ allowUnknown: false });
