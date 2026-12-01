import Joi from "joi";

const isValidTimeZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

/** BR-07: name 2-80 characters; optional IANA time zone. Unknown fields (e.g. status) are rejected. */
export const CreateOrganizationSchema = Joi.object({
  name: Joi.string().trim().min(2).max(80).required().messages({
    "string.min": "Use at least 2 characters",
    "string.max": "Use at most 80 characters",
    "any.required": "Organization name is required",
    "string.empty": "Organization name is required",
  }),
  time_zone: Joi.string()
    .trim()
    .min(1)
    .max(64)
    .custom((value: string, helpers) => (isValidTimeZone(value) ? value : helpers.message({ custom: "Unknown time zone" })))
    .optional(),
});

export const OrganizationUuidSchema = Joi.object({
  organizationUuid: Joi.string().guid({ version: ["uuidv4"] }).required().messages({
    "string.guid": "Not found",
  }),
});
