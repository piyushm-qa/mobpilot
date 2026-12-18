import Joi from "joi";
import {
  BODY_CHANNEL_CLIENTS,
  CLIENT_PLATFORMS,
  CODE_CLIENTS,
  FILE_KINDS,
  ORG_ROLES,
  ORG_STATUSES,
  RECORD_KINDS,
  RELEASE_UPDATE_TYPES,
  SESSION_CLIENTS,
} from "./constants.ts";
import { VERSION_PATTERN } from "./versions.ts";
import { checkPassword } from "./passwordPolicy.ts";
import { USER_STATUSES } from "../services/adminUsers.ts";

/**
 * Request schemas, as before the move. Unknown fields are rejected (Joi's default), so a body
 * cannot smuggle in extra columns.
 */

// ------------------------------------------------------------------ member auth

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
  // The admin panel may leave it out; the organization portal names portal_web.
  client: Joi.string().valid(...CODE_CLIENTS).default("admin_web"),
});

export const SigninCodeResendSchema = Joi.object({
  challenge,
  client: Joi.string().valid(...CODE_CLIENTS).default("admin_web"),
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
 * client (default desktop); web clients send the cookie instead; the admin panel (admin_web) and
 * the organization portal (portal_web) name their client and send their own cookie. The session
 * pins its client, so naming the wrong one fails like an invalid token.
 */
export const RefreshTokenSchema = Joi.object({
  refresh_token: Joi.string().min(20).max(200).optional(),
  client: Joi.string().valid(...BODY_CHANNEL_CLIENTS, ...CODE_CLIENTS).optional(),
}).custom((value, helpers) => {
  // The admin panel and the portal use their own cookie only, never a token in the body.
  if ((CODE_CLIENTS as readonly string[]).includes(value.client)) {
    return value.refresh_token ? helpers.message({ custom: "This client sends no refresh_token" }) : value;
  }
  if (value.client && !value.refresh_token) return helpers.message({ custom: "refresh_token is required" });
  return value;
});

// ------------------------------------------------------------------ admin: people

const adminEmail = Joi.string().trim().min(3).max(254).email({ tlds: { allow: false } }).messages({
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

const uuidOf = (what: string) => Joi.string().guid({ version: ["uuidv4"] }).messages({ "string.guid": `Unknown ${what}` });

export const ListUsersQuerySchema = Joi.object({
  page: Joi.number().integer().min(1).max(10000).default(1),
  limit: Joi.number().integer().min(1).max(100).default(25),
  search: Joi.string().trim().max(100).allow("").default(""),
  status: Joi.string().valid(...USER_STATUSES).optional(),
  // An organization's uuid, or "none" for people in no organization.
  organization: Joi.alternatives(uuidOf("organization"), Joi.string().valid("none")).optional(),
});

export const AddUserSchema = Joi.object({
  first_name: firstName.required(),
  last_name: optionalText(100),
  email: adminEmail.required(),
  phone,
  team: optionalText(80),
  job_title: optionalText(80),
  // None: MobPilot's own staff.
  organization_uuid: uuidOf("organization").allow(null).optional(),
  organization_role: Joi.string().valid(...ORG_ROLES).default("member"),
});

export const EditUserSchema = Joi.object({
  first_name: firstName,
  last_name: optionalText(100),
  email: adminEmail,
  phone,
  team: optionalText(80),
  job_title: optionalText(80),
}).min(1);

export const DesktopAccessSchema = Joi.object({ enabled: Joi.boolean().strict().required() });

export const DisabledSchema = Joi.object({ disabled: Joi.boolean().strict().required() });

const organizationName = Joi.string().trim().min(2).max(80).messages({
  "string.empty": "Enter the organization's name",
  "string.min": "Use at least 2 characters",
  "string.max": "Use at most 80 characters",
  "any.required": "Enter the organization's name",
});

/** Approving a free-trial request: a new organization (name), or an existing one to join. */
export const ApproveSignupSchema = Joi.object({
  organization_name: organizationName.optional(),
  organization_uuid: uuidOf("organization").optional(),
  organization_role: Joi.string().valid(...ORG_ROLES).optional(),
}).oxor("organization_name", "organization_uuid");

// ------------------------------------------------------------------ admin: organizations

export const OrganizationUuidSchema = Joi.object({ uuid: uuidOf("organization").required() });

export const OrganizationMemberParamsSchema = Joi.object({
  uuid: uuidOf("organization").required(),
  userUuid: uuidOf("person").required(),
});

export const ListOrganizationsQuerySchema = Joi.object({
  page: Joi.number().integer().min(1).max(10000).default(1),
  limit: Joi.number().integer().min(1).max(100).default(25),
  search: Joi.string().trim().max(100).allow("").default(""),
  status: Joi.string().valid(...ORG_STATUSES).optional(),
});

export const CreateOrganizationSchema = Joi.object({
  name: organizationName.required(),
  owner_uuid: uuidOf("person").allow(null).optional(),
});

export const RenameOrganizationSchema = Joi.object({ name: organizationName.required() });

export const OrganizationStatusSchema = Joi.object({
  status: Joi.string().valid(...ORG_STATUSES).required(),
  reason: Joi.string().trim().max(200).allow("", null).optional(),
  trial_days: Joi.number().integer().min(1).max(90).when("status", { is: "trial", then: Joi.required(), otherwise: Joi.forbidden() })
    .messages({ "any.required": "Choose how many days to add", "number.max": "Add at most 90 days at a time" }),
});

export const AddMemberSchema = Joi.object({
  user_uuid: uuidOf("person").required(),
  role: Joi.string().valid(...ORG_ROLES).default("member"),
  move: Joi.boolean().default(false),
});

export const MemberRoleSchema = Joi.object({ role: Joi.string().valid(...ORG_ROLES).required() });

// ------------------------------------------------------------------ synced projects (admin panel and portal)

export const ProjectParamsSchema = Joi.object({
  uuid: uuidOf("organization").optional(),
  projectUuid: uuidOf("project").required(),
});

export const RecordParamsSchema = Joi.object({
  uuid: uuidOf("organization").optional(),
  projectUuid: uuidOf("project").required(),
  recordUuid: uuidOf("item").required(),
});

export const FileParamsSchema = Joi.object({
  uuid: uuidOf("organization").optional(),
  fileUuid: uuidOf("file").required(),
});

export const ListProjectsQuerySchema = Joi.object({
  page: Joi.number().integer().min(1).max(10000).default(1),
  limit: Joi.number().integer().min(1).max(100).default(25),
  search: Joi.string().trim().max(100).allow("").default(""),
  owner: uuidOf("person").optional(),
  deleted: Joi.boolean().default(false),
});

const facet = Joi.string().trim().max(120).optional();

export const ListRecordsQuerySchema = Joi.object({
  kind: Joi.string().valid(...RECORD_KINDS).required(),
  page: Joi.number().integer().min(1).max(10000).default(1),
  limit: Joi.number().integer().min(1).max(200).default(50),
  search: Joi.string().trim().max(100).allow("").default(""),
  status: facet,
  severity: facet,
  priority: facet,
  module: facet,
});

export const ListFilesQuerySchema = Joi.object({
  kind: Joi.string().valid(...FILE_KINDS).optional(),
  page: Joi.number().integer().min(1).max(10000).default(1),
  limit: Joi.number().integer().min(1).max(200).default(50),
});

export const FileUrlQuerySchema = Joi.object({ download: Joi.boolean().default(false) });

// ------------------------------------------------------------------ releases

export const ReleaseUuidSchema = Joi.object({
  uuid: Joi.string().guid({ version: ["uuidv4"] }).required().messages({ "string.guid": "Unknown release" }),
});

const notes = Joi.string().trim().max(4000).allow("", null).messages({ "string.max": "Keep the notes under 4000 characters" });

export const CreateReleaseSchema = Joi.object({
  // The exact manifest text and signature from the .sig.json file that release-sign.mjs wrote.
  manifest: Joi.string().min(20).max(4096).required(),
  signature: Joi.string().base64().max(200).required(),
  notes,
  update_type: Joi.string().valid(...RELEASE_UPDATE_TYPES).default("optional"),
});

/** Where the admin panel put the file (the path from its upload token). */
export const CompleteUploadSchema = Joi.object({
  pathname: Joi.string()
    .max(300)
    .pattern(/^releases\/[0-9a-f-]{36}\/[A-Za-z0-9_-]{16}\/[A-Za-z0-9._-]{1,200}$/)
    .required()
    .messages({ "string.pattern.base": "This upload is not for this release" }),
});

export const EditReleaseSchema = Joi.object({
  notes,
  update_type: Joi.string().valid(...RELEASE_UPDATE_TYPES),
}).min(1);

/** Query fallback for clients that cannot set the X-Client-* headers. Never a 400 for a bad version. */
export const UpdateCheckQuerySchema = Joi.object({
  platform: Joi.string().max(16).optional(),
  arch: Joi.string().max(16).optional(),
  version: Joi.string().max(40).optional(),
});
