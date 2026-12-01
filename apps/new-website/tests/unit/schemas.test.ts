import { describe, expect, it } from "vitest";
import { CreateOrganization, OrganizationUuid } from "@/features/account/schemas";
import { LinkToken, SignIn, SignUp, passwordProblem } from "@/features/auth/schemas";
import { fieldErrorsOf } from "@/lib/form-state";

const validSignUp = {
  first_name: "Priya",
  last_name: "",
  email: "priya@example.test",
  password: "Orbit-Lantern-4417",
  confirm: "Orbit-Lantern-4417",
  accept_terms: "on",
};

describe("SignUp (shared by the form and the Server Action)", () => {
  it("accepts a complete form, trims names and the email", () => {
    const parsed = SignUp.parse({ ...validSignUp, first_name: "  Priya ", email: " priya@example.test " });
    expect(parsed.first_name).toBe("Priya");
    expect(parsed.email).toBe("priya@example.test");
  });

  it("requires the terms checkbox (a checked box submits 'on', an unchecked one nothing)", () => {
    const result = SignUp.safeParse({ ...validSignUp, accept_terms: undefined });
    expect(result.success).toBe(false);
    expect(fieldErrorsOf(result.error!)).toMatchObject({ accept_terms: "Accept the terms to continue" });
  });

  it("reports every problem at once, one message per field", () => {
    const result = SignUp.safeParse({ first_name: "", email: "nope", password: "short", confirm: "other", accept_terms: undefined });
    expect(Object.keys(fieldErrorsOf(result.error!)).sort()).toEqual(["accept_terms", "confirm", "email", "first_name", "password"]);
  });

  it("refuses a password that contains the email or its local part", () => {
    expect(passwordProblem("my priya@example.test pass", "priya@example.test")).toBe("Do not use your email address in the password");
    expect(passwordProblem("priya-is-great-1", "priya@example.test")).toBe("Do not use your email address in the password");
    // A local part under 4 characters is not checked (too many false matches).
    expect(passwordProblem("bobsled-winter-9", "bob@example.test")).toBeNull();
  });

  it("counts the 72-character limit in bytes, as bcrypt does", () => {
    expect(passwordProblem("a".repeat(72))).toBeNull();
    expect(passwordProblem("a".repeat(73))).toBe("Use at most 72 characters");
    // 25 × "é" (2 bytes each) = 50 bytes: allowed. 37 × "€" (3 bytes) = 111 bytes: refused.
    expect(passwordProblem("é".repeat(25))).toBeNull();
    expect(passwordProblem("€".repeat(37))).toBe("Use at most 72 characters");
  });

  it("counts the 8-character minimum in characters, not bytes", () => {
    expect(passwordProblem("ééééééé")).toBe("Use at least 8 characters");
    expect(passwordProblem("éééééééé")).toBeNull();
  });
});

describe("SignIn", () => {
  it("needs an email and a password, up to 128 characters", () => {
    expect(SignIn.safeParse({ email: "a@b.test", password: "x" }).success).toBe(true);
    expect(SignIn.safeParse({ email: "a@b.test", password: "" }).success).toBe(false);
    expect(SignIn.safeParse({ email: "a@b.test", password: "x".repeat(129) }).success).toBe(false);
  });
});

describe("LinkToken (from #token= in email links)", () => {
  it("accepts the API's url-safe tokens and refuses anything else", () => {
    expect(LinkToken.safeParse("qWBkkPhnGJ4wSCRkKa7Vm2tJmoQbSAbjdssdKy9xi-0").success).toBe(true);
    expect(LinkToken.safeParse("short").success).toBe(false);
    expect(LinkToken.safeParse("a".repeat(20) + "<script>").success).toBe(false);
  });
});

describe("CreateOrganization", () => {
  const key = "4f2c8a1e-0b7d-4c55-9a3e-1d2f3a4b5c6d";
  it("accepts 2 to 80 characters after trimming", () => {
    expect(CreateOrganization.safeParse({ name: " Ab ", idempotency_key: key }).success).toBe(true);
    expect(CreateOrganization.safeParse({ name: " A ", idempotency_key: key }).success).toBe(false);
    expect(CreateOrganization.safeParse({ name: "x".repeat(81), idempotency_key: key }).success).toBe(false);
  });

  it("refuses an idempotency key the API would reject", () => {
    expect(CreateOrganization.safeParse({ name: "Acme", idempotency_key: "has spaces" }).success).toBe(false);
  });

  it("accepts only v4 uuids as organization ids", () => {
    expect(OrganizationUuid.safeParse("10da2a95-d7eb-4878-9c52-d906ae319f18").success).toBe(true);
    expect(OrganizationUuid.safeParse("../../etc/passwd").success).toBe(false);
  });
});
