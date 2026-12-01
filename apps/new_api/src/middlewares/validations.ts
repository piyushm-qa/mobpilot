import { RequestHandler } from "express";
import Joi from "joi";
import generalResponse from "../helpers/generalResponse";

type Source = "body" | "query" | "params";

/**
 * Validates one part of the request and replaces it with the validated value (defaults,
 * trimming, type conversion), so controllers only ever see checked input.
 *
 * Every problem is reported at once in data.errors as { field, message }. When the only problems
 * are fields the action does not accept, the code is UNEXPECTED_FIELDS, otherwise VALIDATION_FAILED.
 * Values are never logged (they can hold passwords): only the field path and the rule that failed.
 */
const validationMiddleware = (
  schema: Joi.ObjectSchema,
  source: Source | string = "body"
): RequestHandler => {
  const part = source as Source;
  return async (req, res, next) => {
    try {
      const value = await schema.validateAsync(req[part] ?? {}, { abortEarly: false });
      // Express 5 exposes req.query through a getter, so a plain assignment would be ignored.
      Object.defineProperty(req, part, { value, writable: true, configurable: true, enumerable: true });
      return next();
    } catch (error) {
      if (error instanceof Joi.ValidationError) {
        const errors = error.details.map((d) => ({
          field: d.path.join("."),
          message: d.message.replace(/"/g, ""),
        }));
        const onlyUnknown = error.details.every((d) => d.type === "object.unknown");
        console.warn(
          `validation failed on ${req.method} ${req.baseUrl}${req.path}: ` +
            error.details.map((d) => `${d.path.join(".")} (${d.type})`).join(", ")
        );
        const message = errors.length === 1 ? errors[0].message : "Check the highlighted fields.";
        return generalResponse(
          res,
          { errors },
          message,
          "error",
          400,
          onlyUnknown ? "UNEXPECTED_FIELDS" : "VALIDATION_FAILED"
        );
      }
      return generalResponse(res, null, "The request could not be validated.", "error", 400, "VALIDATION_FAILED");
    }
  };
};

export default validationMiddleware;
