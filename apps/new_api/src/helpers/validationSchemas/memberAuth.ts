import Joi from "joi";
import { BODY_CHANNEL_CLIENTS, CLIENT_PLATFORMS, SESSION_CLIENTS } from "../constants";
import { VERSION_PATTERN } from "../versions";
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

/** The challenge the admin sign-in answered with: the random token, base64url. */
const challenge = Joi.string().pattern(/^[A-Za-z0-9_-]{43}$/).required().messages({
  "any.required": "Sign in again",
  "string.pattern.base": "Sign in again",
});

export const SigninCodeSchema = Joi.object({
  challenge,
  code: Joi.string().trim().pattern(/^\d{6}$/).required().messages({
    "any.required": "Enter the 6-digit code",
    "string.empty": "Enter the 6-digit code",
    "string.pattern.base": "Enter the 6-digit code from the email",
  }),
  client: Joi.string().valid("admin_web").default("admin_web"),
});

export const SigninCodeResendSchema = Joi.object({
  challenge,
  client: Joi.string().valid("admin_web").default("admin_web"),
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
  // What the desktop app reports about itself; shown to the admin.
  client_platform: Joi.string().valid(...CLIENT_PLATFORMS).optional(),
  client_version: Joi.string().trim().pattern(VERSION_PATTERN).max(32).optional(),
  client_build: Joi.string().trim().pattern(/^[A-Za-z0-9._-]{1,32}$/).optional(),
});

export const ChangePasswordSchema = Joi.object({
  current_password: anyPassword,
  new_password: anyPassword,
});

/**
 * Body-channel clients (desktop, web_bff) send the refresh token in the body and name their
 * client (default desktop); web clients send the cookie instead; the admin panel names its client
 * (admin_web) and sends its own cookie. The session pins its client, so naming the wrong one
 * fails like an invalid token.
 */
export const RefreshTokenSchema = Joi.object({
  refresh_token: Joi.string().min(20).max(200).optional(),
  client: Joi.string().valid(...BODY_CHANNEL_CLIENTS, "admin_web").optional(),
}).custom((value, helpers) => {
  // The admin panel uses its own cookie only, never a token in the body.
  if (value.client === "admin_web") {
    return value.refresh_token ? helpers.message({ custom: "The admin panel sends no refresh_token" }) : value;
  }
  if (value.client && !value.refresh_token) return helpers.message({ custom: "refresh_token is required" });
  return value;
});
