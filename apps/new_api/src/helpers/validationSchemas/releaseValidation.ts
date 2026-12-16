import Joi from "joi";
import { RELEASE_UPDATE_TYPES } from "../constants";

/** Admin releases (routes/adminReleases.ts) and the app's update check (routes/app.ts). */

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
