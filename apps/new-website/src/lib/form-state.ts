import type { $ZodError } from "zod/v4/core";

/**
 * The result a form's Server Action returns: serializable, never an exception for an expected
 * failure (data-fetching-and-mutations.md:142-151). `values` carries back non-secret input, so a form
 * submitted before hydration shows what was typed. Passwords are never returned.
 */
export type FormState<Extra extends object = Record<never, never>> = {
  status: "idle" | "error" | "success";
  /** The API's (or this site's) error code. UI branches on this, never on the message. */
  code?: string;
  message?: string;
  fieldErrors?: Record<string, string>;
  values?: Record<string, string>;
} & Partial<Extra>;

export const initialFormState: FormState = { status: "idle" };

/** Reads a text field from FormData; a missing field is undefined, never "null". */
export function formText(formData: FormData, name: string): string | undefined {
  const value = formData.get(name);
  return typeof value === "string" ? value : undefined;
}

/** First message per field from a zod error, in the shape the forms display. */
export function fieldErrorsOf(error: $ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const field = String(issue.path[0] ?? "");
    if (field && !(field in out)) out[field] = issue.message;
  }
  return out;
}
