// @vitest-environment node
import { describe, expect, it } from "vitest";
import { safeNext } from "@/lib/server/safe-next";

describe("safeNext: where to go after signing in", () => {
  it.each([
    ["/account", "/account"],
    ["/account?tab=orgs", "/account?tab=orgs"],
    ["/account/settings", "/account/settings"],
  ])("keeps %s", (input, expected) => {
    expect(safeNext(input)).toBe(expected);
  });

  it.each([
    ["//evil.example", "protocol-relative URL"],
    ["/\\evil.example", "backslash trick"],
    ["https://evil.example/account", "absolute URL"],
    ["javascript:alert(1)", "script URL"],
    ["/account\u0000", "control character"],
    ["/signin", "a page outside the signed-in area"],
    ["/accountant", "a prefix that is not a path segment"],
    ["/api/session/end?next=/account", "an API route"],
    ["", "empty"],
    [undefined, "missing"],
    [42, "not a string"],
    [`/account/${"a".repeat(600)}`, "too long"],
  ] as Array<[unknown, string]>)("refuses %s (%s) and falls back to /account", (input) => {
    expect(safeNext(input)).toBe("/account");
  });

  it("drops a fragment and keeps only path and query", () => {
    expect(safeNext("/account?x=1#token=abc")).toBe("/account?x=1");
  });
});
