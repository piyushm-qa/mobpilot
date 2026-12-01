import Joi from "joi";

export const UserByIdSchema = Joi.object({
  userId: Joi.number().integer().positive().required().messages({
    "number.base": "User ID must be a number",
    "number.integer": "User ID must be an integer",
    "number.positive": "User ID must be positive",
    "any.required": "User ID is required",
  }),
}).options({ allowUnknown: false });

export const GetUsersQuerySchema = Joi.object({
  page: Joi.number().integer().min(1).max(10000).optional().default(1),
  limit: Joi.number().integer().min(1).max(100).optional().default(10),
  search: Joi.string().trim().max(255).optional().allow("").default(""),
  sortBy: Joi.string()
    .valid(
      "created_at",
      "updated_at",
      "first_name",
      "last_name",
      "email",
      "is_active"
    )
    .optional()
    .default("created_at"),
  sortOrder: Joi.string()
    .valid("ASC", "DESC", "asc", "desc")
    .optional()
    .default("DESC"),
}).options({ allowUnknown: false });

export const CreateUserSchema = Joi.object({
  email: Joi.string().email().required().messages({
    "string.email": "Please provide a valid email address",
    "any.required": "Email is required",
  }),

  first_name: Joi.string().min(2).max(100).required().messages({
    "string.min": "First name must be at least 2 characters long",
    "string.max": "First name cannot exceed 100 characters",
    "any.required": "First name is required",
  }),

  last_name: Joi.string().min(2).max(100).required().messages({
    "string.min": "Last name must be at least 2 characters long",
    "string.max": "Last name cannot exceed 100 characters",
    "any.required": "Last name is required",
  }),
});

export const UpdateUserSchema = Joi.object({
  first_name: Joi.string().min(2).max(100).required().messages({
    "string.min": "First name must be at least 2 characters long",
    "string.max": "First name cannot exceed 100 characters",
    "any.required": "First name is required",
  }),

  last_name: Joi.string().min(2).max(100).required().messages({
    "string.min": "Last name must be at least 2 characters long",
    "string.max": "Last name cannot exceed 100 characters",
    "any.required": "Last name is required",
  }),
});

export const UpdateUserStatus = Joi.object({
  is_active: Joi.boolean().required().messages({
    "any.required": "Active Status is required",
  }),
});

export const UpdateUserSuspendStatus = Joi.object({
  is_suspended: Joi.boolean().required().messages({
    "any.required": "Suspend Status is required",
  }),
});
