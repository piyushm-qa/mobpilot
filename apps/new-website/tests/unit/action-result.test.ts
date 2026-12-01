// @vitest-environment node
import { describe, expect, it } from "vitest";
import { failureState } from "@/lib/server/action-result";
import { ApiError } from "@/lib/server/backend";

describe("failureState: an API error as a form's state", () => {
  it("leaves fieldErrors out when the error is about the whole form", () => {
    // Regression: `{}` is truthy, so forms hid the message ("wrong email or password") behind it.
    const state = failureState(new ApiError({ status: 401, code: "INVALID_CREDENTIALS", message: "Email or password is incorrect." }));
    expect(state).toEqual({ status: "error", code: "INVALID_CREDENTIALS", message: "Email or password is incorrect.", fieldErrors: undefined, values: undefined });
  });

  it("keeps field errors from the API", () => {
    const state = failureState(
      new ApiError({ status: 400, code: "VALIDATION_FAILED", message: "Check the highlighted fields.", fieldErrors: { password: "This password is too common." } })
    );
    expect(state.fieldErrors).toEqual({ password: "This password is too common." });
  });

  it("turns a rate limit into a wait in minutes", () => {
    expect(failureState(new ApiError({ status: 429, code: "RATE_LIMITED", message: "x", retryAfterSec: 61 })).message).toBe(
      "Too many attempts. Try again in 2 minutes."
    );
    expect(failureState(new ApiError({ status: 429, code: "RATE_LIMITED", message: "x", retryAfterSec: 30 })).message).toBe(
      "Too many attempts. Try again in 1 minute."
    );
  });

  it("rethrows anything that is not an API error (a bug, for the error boundary)", () => {
    expect(() => failureState(new TypeError("boom"))).toThrow(TypeError);
  });
});
