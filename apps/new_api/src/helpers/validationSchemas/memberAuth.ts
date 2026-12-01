import Joi from "joi";
import { BODY_CHANNEL_CLIENTS, SESSION_CLIENTS } from "../constants";
import { checkPassword } from "../passwordPolicy";

/**
 * Request schemas of the member (MobPilot account) auth routes. Unknown fields are rejected
 * (Joi's default), so a body cannot smuggle in extra columns.
 */

const email = Joi.string().trim().min(3).max(254).email({ tlds: { allow: false } }).required().messages({
  "string.email": "Enter a valid email address",
  "any.required": "Email is required",
  "string.empty": "Email is required",
});

const anyPassword = Joi.string().min(1).max(128).required().messages({
  "any.required": "Password is required",
  "string.empty": "Password is required",
  "string.max": "Use at most 72 characters",
});

/** Applies the password policy inside the schema, so every problem comes back in one response. */
const newPassword = anyPassword.custom((value: string, helpers) => {
  const owner = helpers.state.ancestors?.[0]?.email;
  const issue = checkPassword(value, typeof owner === "string" ? owner : "")[0];
  return issue ? helpers.message({ custom: issue.message }) : value;
});

const linkToken = Joi.string().min(20).max(200).required().messages({
  "any.required": "The link is missing its token",
  "string.min": "This link is invalid or has expired",
  "string.max": "This link is invalid or has expired",
});

export const SignupSchema = Joi.object({
  first_name: Joi.string().trim().min(1).max(100).required().messages({ "any.required": "First name is required", "string.empty": "First name is required" }),
  last_name: Joi.string().trim().max(100).allow("").optional(),
  email,
  password: newPassword,
  accept_terms: Joi.boolean().valid(true).required().messages({
    "any.only": "You must accept the terms to continue",
    "any.required": "You must accept the terms to continue",
  }),
});

export const LinkTokenSchema = Joi.object({ token: linkToken });

export const EmailSchema = Joi.object({ email });

export const ResetPasswordSchema = Joi.object({ token: linkToken, password: newPassword });

export const SigninSchema = Joi.object({
  email,
  password: anyPassword,
  client: Joi.string().valid(...SESSION_CLIENTS).default("web"),
  device_name: Joi.string().trim().max(100).optional(),
});

/**
 * Body-channel clients (desktop, web_bff) send the refresh token in the body and name their
 * client (default desktop); web clients send the cookie instead. The session pins its client,
 * so naming the wrong one fails like an invalid token.
 */
export const RefreshTokenSchema = Joi.object({
  refresh_token: Joi.string().min(20).max(200).optional(),
  client: Joi.string().valid(...BODY_CHANNEL_CLIENTS).optional(),
}).with("client", "refresh_token");
