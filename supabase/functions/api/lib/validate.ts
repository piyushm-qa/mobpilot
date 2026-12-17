import type Joi from "joi";
import { AppError } from "./http.ts";

/**
 * Validates one part of the request and returns the validated value (defaults, trimming, type
 * conversion), so services only ever see checked input.
 *
 * Every problem is reported at once in data.errors as { field, message }. When the only problems
 * are fields the action does not accept, the code is UNEXPECTED_FIELDS, otherwise VALIDATION_FAILED.
 * Values are never logged (they can hold passwords): only the field path and the rule that failed.
 */
// deno-lint-ignore no-explicit-any
export const check = <T = any>(schema: Joi.Schema, value: unknown, where: string): T => {
  const result = schema.validate(value ?? {}, { abortEarly: false });
  if (!result.error) return result.value as T;
  const details = result.error.details ?? [];
  if (!details.length) throw new AppError("The request could not be validated.", "VALIDATION_FAILED", 400);
  const errors = details.map((d) => ({ field: d.path.join("."), message: d.message.replace(/"/g, "") }));
  const onlyUnknown = details.every((d) => d.type === "object.unknown");
  console.warn(`validation failed on ${where}: ${details.map((d) => `${d.path.join(".")} (${d.type})`).join(", ")}`);
  const message = errors.length === 1 ? errors[0].message : "Check the highlighted fields.";
  throw new AppError(message, onlyUnknown ? "UNEXPECTED_FIELDS" : "VALIDATION_FAILED", 400, { errors });
};
