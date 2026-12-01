import "server-only";
import type { $ZodError } from "zod/v4/core";
import { fieldErrorsOf, type FormState } from "@/lib/form-state";
import { ApiError } from "./backend";

/**
 * Turns an expected failure into the form's state. An ApiError becomes a message chosen by its code;
 * anything else is unexpected and is rethrown to the error boundary.
 */
export function failureState(error: unknown, values?: Record<string, string>): FormState {
  if (!(error instanceof ApiError)) throw error;
  // No field errors means the message is for the whole form: leave fieldErrors out rather than {}.
  const fieldErrors = Object.keys(error.fieldErrors).length > 0 ? error.fieldErrors : undefined;
  return { status: "error", code: error.code, message: userMessage(error), fieldErrors, values };
}

export function invalidState(error: $ZodError, values?: Record<string, string>): FormState {
  return { status: "error", code: "VALIDATION_FAILED", message: "Check the highlighted fields.", fieldErrors: fieldErrorsOf(error), values };
}

function userMessage(error: ApiError): string {
  if (error.code === "RATE_LIMITED") {
    const minutes = error.retryAfterSec ? Math.max(1, Math.ceil(error.retryAfterSec / 60)) : null;
    return minutes ? `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.` : "Too many attempts. Try again in a few minutes.";
  }
  return error.message;
}
