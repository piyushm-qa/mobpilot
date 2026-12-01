"use client";

import { Button, Checkbox, Input } from "antd";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { IconCheck, IconLink, IconMail, IconSignIn } from "@/components/icons";
import s from "@/components/layout/auth.module.css";
import { FormField, RequiredMark, fieldAria, fieldStyles } from "@/components/ui/form-field";
import { FormMessage } from "@/components/ui/form-message";
import { PasswordInput } from "@/components/ui/password-input";
import { SubmitButton } from "@/components/ui/submit-button";
import { useActionForm } from "@/hooks/use-action-form";
import { useLengthLimit } from "@/hooks/use-length-limit";
import { cn } from "@/lib/utils";
import { LIMITS, SignUp } from "../schemas";
import { signUpAction } from "../server/actions";
import { ProgressSteps } from "./progress-steps";
import { ResendLink } from "./resend-link";

/**
 * Sign up: the form, then "You're almost done" with the next steps.
 * The API gives the same answer whether or not the email already has an account, so the wording
 * after sending stays neutral.
 */
export function SignUpFlow() {
  const form = useActionForm(signUpAction, { schema: SignUp });
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [email, setEmail] = useState(form.state.values?.email ?? "");
  const firstName = useLengthLimit(LIMITS.nameMax);
  const lastName = useLengthLimit(LIMITS.nameMax);
  const emailLimit = useLengthLimit(LIMITS.emailMax);
  const passwordLimit = useLengthLimit(LIMITS.passwordMaxBytes);

  if (form.state.status === "success") return <SignUpSent email={form.state.values?.email ?? email} />;

  const lengthOk = [...password].length >= LIMITS.passwordMinChars;
  const matches = confirm.length > 0 && confirm === password;
  const err = (field: string, overLimit?: { overLimit: boolean; message: string }) => form.errorOf(field) ?? (overLimit?.overLimit ? overLimit.message : undefined);

  return (
    <>
      <div>
        <h1>Start your free trial</h1>
        <p className={s.lead}>Create your account. You&apos;ll set up your organization after you verify your email.</p>
      </div>
      <ProgressSteps current={1} />
      <form className={s.form} {...form.formProps}>
        <FormMessage tone="error">{form.state.status === "error" && !form.state.fieldErrors ? form.state.message : undefined}</FormMessage>
        <div className={s["row-2"]}>
          <FormField id={form.fieldId("first_name")} label="First name" required error={err("first_name", firstName)}>
            <Input
              name="first_name"
              autoComplete="given-name"
              placeholder="Enter your first name"
              defaultValue={form.state.values?.first_name}
              onChange={() => form.clear("first_name")}
              {...firstName.inputProps}
              {...fieldAria(form.fieldId("first_name"), { error: err("first_name", firstName), required: true })}
            />
          </FormField>
          <FormField id={form.fieldId("last_name")} label="Last name" optional error={err("last_name", lastName)}>
            <Input
              name="last_name"
              autoComplete="family-name"
              placeholder="Enter your last name"
              defaultValue={form.state.values?.last_name}
              onChange={() => form.clear("last_name")}
              {...lastName.inputProps}
              {...fieldAria(form.fieldId("last_name"), { error: err("last_name", lastName) })}
            />
          </FormField>
        </div>
        <FormField id={form.fieldId("email")} label="Work email" required error={err("email", emailLimit)}>
          <Input
            name="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            placeholder="Enter your work email"
            value={email}
            onChange={(event) => {
              setEmail(event.target.value);
              form.clear("email");
            }}
            {...emailLimit.inputProps}
            {...fieldAria(form.fieldId("email"), { error: err("email", emailLimit), required: true })}
          />
        </FormField>
        <FormField
          id={form.fieldId("password")}
          label="Password"
          required
          hint="At least 8 characters. A short phrase is easy to remember."
          hintMet={lengthOk}
          error={err("password", passwordLimit)}
        >
          <PasswordInput
            name="password"
            autoComplete="new-password"
            placeholder="Create a password"
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
              form.clear("password");
            }}
            {...passwordLimit.inputProps}
            {...fieldAria(form.fieldId("password"), { error: err("password", passwordLimit), hint: true, required: true })}
          />
        </FormField>
        <FormField id={form.fieldId("confirm")} label="Confirm password" required hint={matches ? "Passwords match" : undefined} hintMet={matches} error={err("confirm")}>
          <PasswordInput
            name="confirm"
            autoComplete="new-password"
            placeholder="Enter the password again"
            maxLength={LIMITS.passwordMaxBytes}
            value={confirm}
            onChange={(event) => {
              setConfirm(event.target.value);
              form.clear("confirm");
            }}
            {...fieldAria(form.fieldId("confirm"), { error: err("confirm"), hint: matches, required: true })}
          />
        </FormField>
        <div className={fieldStyles.field}>
          {/* antd's Checkbox renders its own <label> around the box and the text. */}
          <Checkbox
            className={fieldStyles.check}
            name="accept_terms"
            id={form.fieldId("accept_terms")}
            aria-required="true"
            aria-invalid={err("accept_terms") ? true : undefined}
            aria-describedby={`${form.fieldId("accept_terms")}-error`}
            onChange={() => form.clear("accept_terms")}
          >
            I agree to the <a href="/terms">terms of service</a> and <a href="/privacy">privacy policy</a>.
            <RequiredMark />
          </Checkbox>
          <span id={`${form.fieldId("accept_terms")}-error`} className={fieldStyles.error} aria-live="polite">
            {err("accept_terms")}
          </span>
        </div>
        <SubmitButton pendingLabel="Creating your account…" pending={form.pending}>
          Create account
        </SubmitButton>
      </form>
      <p className={s["foot-note"]}>
        Already have an account? <Link href="/signin">Sign in</Link>
      </p>
    </>
  );
}

const REDIRECT_SECONDS = 10;

/** After sign-up: what to do next, then on to sign-in after 10 s unless the person stays (WCAG 2.2.1). */
function SignUpSent({ email }: { email: string }) {
  const router = useRouter();
  const heading = useRef<HTMLHeadingElement>(null);
  const [left, setLeft] = useState(REDIRECT_SECONDS);
  const [staying, setStaying] = useState(false);
  const target = "/signin?registered=1";

  useEffect(() => {
    heading.current?.focus();
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    if (staying) return;
    if (left <= 0) {
      router.push(target);
      return;
    }
    const timer = window.setTimeout(() => setLeft((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [left, staying, router]);

  return (
    <>
      <ProgressSteps current={2} />
      <div className={s.state}>
        <div className={cn(s["state-icon"], s.success)}>
          <IconCheck />
        </div>
        <h1 ref={heading} tabIndex={-1}>
          You&apos;re almost done
        </h1>
        <p className={s.lead}>
          Your registration was received. We sent an email to <strong>{email}</strong>. Follow these steps to start using MobPilot:
        </p>
        <ol className={s.steps}>
          <li>
            <span className={s["step-num"]} aria-hidden="true">
              <IconMail />
            </span>
            <span>
              <strong>Open the email from MobPilot.</strong> It can take a minute. Check your spam folder if you don&apos;t see it.
            </span>
          </li>
          <li>
            <span className={s["step-num"]} aria-hidden="true">
              <IconLink />
            </span>
            <span>
              <strong>Click the link in the email</strong> to verify your address. The link works once and expires in 24 hours.
            </span>
          </li>
          <li>
            <span className={s["step-num"]} aria-hidden="true">
              <IconSignIn />
            </span>
            <span>
              <strong>Sign in</strong> and create your organization to start your 14-day free trial.
            </span>
          </li>
        </ol>
        <Button type="primary" block href={target}>
          Go to sign in
        </Button>
        <p className={s["redirect-note"]} aria-live="polite">
          {staying ? (
            "You can go to the sign-in page whenever you are ready."
          ) : (
            <>
              Taking you to the sign-in page in {left} seconds.{" "}
              <button className={s["link-button"]} type="button" onClick={() => setStaying(true)}>
                Stay on this page
              </button>
            </>
          )}
        </p>
        <ResendLink email={email} onSent={() => setStaying(true)} />
      </div>
    </>
  );
}
