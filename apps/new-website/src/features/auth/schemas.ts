import * as z from "zod/mini";
import type { $RefinementCtx } from "zod/v4/core";

/**
 * Sign-up and sign-in input, shared by the forms (instant feedback) and the Server Actions (the
 * check that counts). One schema, imported twice (data-fetching-and-mutations.md:219-222).
 *
 * The limits mirror the API's (apps/new_api helpers/validationSchemas/memberAuth.ts and
 * passwordPolicy.ts), which stays the final word: its common-password list is checked there only.
 *
 * zod/mini rather than zod: these schemas ship to the browser, and the full library added about
 * 40 KB (gzip) to every form page.
 */
export const LIMITS = {
  emailMax: 254,
  nameMax: 100,
  passwordMinChars: 8,
  /** bcrypt reads 72 bytes; the API refuses longer passwords. */
  passwordMaxBytes: 72,
  /** The API accepts up to 128 characters at sign-in (older passwords). */
  signInPasswordMax: 128,
  tokenMin: 20,
  tokenMax: 200,
} as const;

const utf8Bytes = (value: string) => new TextEncoder().encode(value).length;

export const Email = z.pipe(
  z.string({ error: "Enter your email address" }).check(
    z.trim(),
    z.minLength(1, "Enter your email address"),
    z.maxLength(LIMITS.emailMax, `Use at most ${LIMITS.emailMax} characters`)
  ),
  z.email("Enter a valid email address")
);

/** BR-02: at least 8 characters, at most 72 bytes, not containing the email address. */
export function passwordProblem(password: string, email = ""): string | null {
  if ([...password].length < LIMITS.passwordMinChars) return `Use at least ${LIMITS.passwordMinChars} characters`;
  if (utf8Bytes(password) > LIMITS.passwordMaxBytes) return `Use at most ${LIMITS.passwordMaxBytes} characters`;
  const lower = password.toLowerCase();
  const mail = email.trim().toLowerCase();
  const local = mail.split("@")[0] ?? "";
  if (mail && (lower.includes(mail) || (local.length >= 4 && lower.includes(local)))) {
    return "Do not use your email address in the password";
  }
  return null;
}

const NewPassword = z.string({ error: "Enter a password" }).check(z.minLength(1, "Enter a password"));
const Confirm = z.string({ error: "Enter the password again" }).check(z.minLength(1, "Enter the password again"));

/**
 * Password checks across fields (policy, email, confirmation). They run even when other fields
 * already failed (zod skips object refinements after an issue unless `when` says otherwise), so a
 * form shows every problem in one go, as the API does. The values may be unparsed here: guard them.
 */
const text = (value: unknown) => (typeof value === "string" ? value : "");
const always = { when: () => true };

function checkPasswords(value: unknown, ctx: $RefinementCtx<unknown>, emailKey?: string) {
  const fields = (value ?? {}) as Record<string, unknown>;
  const password = text(fields.password);
  const confirm = text(fields.confirm);
  if (password) {
    const problem = passwordProblem(password, emailKey ? text(fields[emailKey]) : "");
    if (problem) ctx.addIssue({ code: "custom", path: ["password"], message: problem, input: value });
  }
  if (password && confirm && password !== confirm) {
    ctx.addIssue({ code: "custom", path: ["confirm"], message: "The passwords do not match", input: value });
  }
}

const FirstName = z
  .string({ error: "Enter your first name" })
  .check(z.trim(), z.minLength(1, "Enter your first name"), z.maxLength(LIMITS.nameMax, `Use at most ${LIMITS.nameMax} characters`));

export const SignUp = z
  .object({
    first_name: FirstName,
    last_name: z.optional(z.string().check(z.trim(), z.maxLength(LIMITS.nameMax, `Use at most ${LIMITS.nameMax} characters`))),
    email: Email,
    password: NewPassword,
    confirm: Confirm,
    // A checked HTML checkbox submits "on"; an unchecked one submits nothing.
    accept_terms: z.literal("on", { error: "Accept the terms to continue" }),
  })
  .check(z.superRefine((value, ctx) => checkPasswords(value, ctx as $RefinementCtx<unknown>, "email"), always));

export const SignIn = z.object({
  email: Email,
  password: z
    .string({ error: "Enter your password" })
    .check(z.minLength(1, "Enter your password"), z.maxLength(LIMITS.signInPasswordMax, `Use at most ${LIMITS.signInPasswordMax} characters`)),
});

export const EmailOnly = z.object({ email: Email });

export const LinkToken = z
  .string({ error: "This link is missing its code" })
  .check(
    z.minLength(LIMITS.tokenMin, "This link is invalid or has expired"),
    z.maxLength(LIMITS.tokenMax, "This link is invalid or has expired"),
    z.regex(/^[A-Za-z0-9_-]+$/, "This link is invalid or has expired")
  );

export const VerifyEmail = z.object({ token: LinkToken });

export const ResetPassword = z
  .object({ token: LinkToken, password: NewPassword, confirm: Confirm })
  .check(z.superRefine((value, ctx) => checkPasswords(value, ctx as $RefinementCtx<unknown>), always));
