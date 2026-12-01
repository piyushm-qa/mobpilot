import Joi from "joi";

export const GetUserByIdSchema = Joi.object({
  id: Joi.number().integer().positive().required().messages({
    "number.base": "User ID must be a number",
    "number.integer": "User ID must be an integer",
    "number.positive": "User ID must be positive",
    "any.required": "User ID is required",
  }),
}).options({ allowUnknown: false });

export const UpdateProfileSchema = Joi.object({
  first_name: Joi.string().trim().min(2).max(100).required().messages({
    "string.base": "First name must be a string",
    "string.empty": "First name cannot be empty",
    "string.min": "First name must be at least 2 characters long",
    "string.max": "First name cannot exceed 100 characters",
    "any.required": "First name is required",
  }),

  last_name: Joi.string().trim().min(2).max(100).required().messages({
    "string.base": "Last name must be a string",
    "string.empty": "Last name cannot be empty",
    "string.min": "Last name must be at least 2 characters long",
    "string.max": "Last name cannot exceed 100 characters",
    "any.required": "Last name is required",
  }),
}).options({ allowUnknown: false });

export const UpdateProfilePictureSchema = Joi.object({
  // No body validation needed as we're using multer for file validation
}).options({ allowUnknown: true });
