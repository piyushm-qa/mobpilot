"use client";

import { Input, type InputRef } from "antd";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef } from "react";
import { IconFieldMail, IconLock } from "@/components/icons";
import { announceSignOut } from "@/lib/client/session-channel";
import s from "@/components/layout/auth.module.css";
import { FormField, fieldAria } from "@/components/ui/form-field";
import { FormMessage } from "@/components/ui/form-message";
import { PasswordInput } from "@/components/ui/password-input";
import { SubmitButton } from "@/components/ui/submit-button";
import { useActionForm } from "@/hooks/use-action-form";
import { useLengthLimit } from "@/hooks/use-length-limit";
import { LIMITS, SignIn } from "../schemas";
import { signInAction } from "../server/actions";

/**
 * Sign in. On success the action sets the session cookies and redirects to `next` (only paths in
 * the signed-in area are accepted, checked on the server).
 */
export function SignInForm() {
  const form = useActionForm(signInAction, { schema: SignIn });
  const password = useRef<InputRef>(null);
  const emailLimit = useLengthLimit(LIMITS.emailMax);
  const passwordLimit = useLengthLimit(LIMITS.signInPasswordMax);

  // A wrong password: select it so the person can retype it straight away.
  useEffect(() => {
    if (form.state.code === "INVALID_CREDENTIALS") password.current?.select();
  }, [form.state]);

  const err = (field: string, limit?: { overLimit: boolean; message: string }) => form.errorOf(field) ?? (limit?.overLimit ? limit.message : undefined);
  const formError = form.state.status === "error" && !form.state.fieldErrors ? form.state.message : undefined;

  return (
    <>
      <div>
        <h1>Sign in</h1>
        <p className={s.lead}>Welcome back. Sign in to see your organization and projects.</p>
      </div>
      <Suspense fallback={null}>
        <SignInNotice />
      </Suspense>
      <form className={s.form} {...form.formProps}>
        <FormMessage tone="error">{formError}</FormMessage>
        <Suspense fallback={null}>
          <NextField />
        </Suspense>
        <FormField id={form.fieldId("email")} label="Email" required error={err("email", emailLimit)}>
          <Input
            name="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            prefix={<IconFieldMail />}
            placeholder="Enter your email"
            defaultValue={form.state.values?.email}
            onChange={() => form.clear("email")}
            {...emailLimit.inputProps}
            {...fieldAria(form.fieldId("email"), { error: err("email", emailLimit), required: true })}
          />
        </FormField>
        <FormField id={form.fieldId("password")} label="Password" required error={err("password", passwordLimit)}>
          <PasswordInput
            ref={password}
            name="password"
            autoComplete="current-password"
            prefix={<IconLock />}
            placeholder="Enter your password"
            onChange={() => form.clear("password")}
            {...passwordLimit.inputProps}
            {...fieldAria(form.fieldId("password"), { error: err("password", passwordLimit), required: true })}
          />
        </FormField>
        <p className={s["forgot-link"]}>
          <Link href="/forgot-password">Forgot your password?</Link>
        </p>
        <SubmitButton pendingLabel="Signing in…" pending={form.pending}>
          Sign in
        </SubmitButton>
      </form>
      <p className={s["foot-note"]}>
        New to MobPilot? <Link href="/signup">Start a free trial</Link>
      </p>
    </>
  );
}

const NOTICES: Record<string, { tone: "success" | "info" | "warning"; text: string }> = {
  verified: { tone: "success", text: "Your email is verified. Sign in to continue." },
  reset: { tone: "success", text: "Your password was changed. Sign in with the new password." },
  registered: { tone: "info", text: "Check your inbox for the verification link, then sign in." },
  ended: { tone: "info", text: "Your session has ended. Sign in again." },
  signed_out: { tone: "success", text: "You are signed out." },
  everywhere: { tone: "success", text: "You are signed out on every device." },
  partial: { tone: "warning", text: "You are signed out here, but we couldn't reach MobPilot to sign out your other devices. Sign in and try again." },
};

/** The message for the page this person came from (after verifying, a reset, a sign-up or a sign-out). */
function SignInNotice() {
  const params = useSearchParams();
  const key = params.get("verified")
    ? "verified"
    : params.get("reset")
      ? "reset"
      : params.get("registered")
        ? "registered"
        : params.get("reason") === "ended"
          ? "ended"
          : params.get("signed_out");
  const notice = key ? NOTICES[key] : undefined;
  const signedOut = Boolean(params.get("signed_out"));
  // This browser's cookies are gone by now: tell the site's other open tabs to leave the account pages.
  useEffect(() => {
    if (signedOut) announceSignOut();
  }, [signedOut]);
  return (
    <FormMessage tone={notice?.tone ?? "info"} className={notice ? "mt-6" : undefined}>
      {notice?.text}
    </FormMessage>
  );
}

/** Where to go after signing in. The server accepts only paths inside the signed-in area. */
function NextField() {
  const next = useSearchParams().get("next");
  return next ? <input type="hidden" name="next" value={next} /> : null;
}
