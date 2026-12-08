"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { IconAlert, IconLock } from "@/components/icons";
import s from "@/components/layout/auth.module.css";
import { FormField, fieldAria } from "@/components/ui/form-field";
import { FormMessage } from "@/components/ui/form-message";
import { PasswordInput } from "@/components/ui/password-input";
import { SubmitButton } from "@/components/ui/submit-button";
import { useActionForm } from "@/hooks/use-action-form";
import { useLengthLimit } from "@/hooks/use-length-limit";
import { takeFragmentToken } from "@/lib/client/fragment-token";
import { cn } from "@/lib/utils";
import { LIMITS, ResetPassword } from "../schemas";
import { resetPasswordAction } from "../server/actions";

/**
 * Set a new password from the reset link (`/reset-password#token=…`). The token is taken from the
 * address bar on load and sent with the form; submitting is not possible until it has been read.
 * On success the action signs this browser out and redirects to sign-in.
 */
export function ResetPasswordForm() {
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const passwordLimit = useLengthLimit(LIMITS.passwordMaxBytes);
  const form = useActionForm(resetPasswordAction, { schema: ResetPassword });

  // The token is in the URL fragment, which the server never sees: read it once after mount.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => setToken(takeFragmentToken()), []);

  if (token === null || form.state.code === "LINK_INVALID") {
    return (
      <div className={s.state}>
        <div className={cn(s["state-icon"], s.problem)}>
          <IconAlert />
        </div>
        <h1 tabIndex={-1}>This link didn&apos;t work</h1>
        <p className={s.lead}>
          {token === null
            ? "This page needs the link from your reset email. Open the link from your email again, or ask for a new one."
            : "Reset links work once and expire after 60 minutes. Ask for a new one."}
        </p>
        <p className={s["foot-note"]}>
          <Link href="/forgot-password">Request a new link</Link>
        </p>
      </div>
    );
  }

  const lengthOk = [...password].length >= LIMITS.passwordMinChars;
  const matches = confirm.length > 0 && confirm === password;
  const passwordError = form.errorOf("password") ?? (passwordLimit.overLimit ? passwordLimit.message : undefined);

  return (
    <>
      <div>
        <h1>Set a new password</h1>
        <p className={s.lead}>Choose a new password for your MobPilot account. You&apos;ll be signed out on every device, including this one.</p>
      </div>
      <form className={s.form} {...form.formProps}>
        <FormMessage tone="error">{form.state.status === "error" && !form.state.fieldErrors ? form.state.message : undefined}</FormMessage>
        <input type="hidden" name="token" value={token ?? ""} />
        <FormField id={form.fieldId("password")} label="New password" required hint="At least 8 characters." hintMet={lengthOk} error={passwordError}>
          <PasswordInput
            name="password"
            autoComplete="new-password"
            prefix={<IconLock />}
            placeholder="Create a new password"
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
              form.clear("password");
            }}
            {...passwordLimit.inputProps}
            {...fieldAria(form.fieldId("password"), { error: passwordError, hint: true, required: true })}
          />
        </FormField>
        <FormField id={form.fieldId("confirm")} label="Confirm new password" required hint={matches ? "Passwords match" : undefined} hintMet={matches} error={form.errorOf("confirm")}>
          <PasswordInput
            name="confirm"
            autoComplete="new-password"
            prefix={<IconLock />}
            placeholder="Re-enter the new password"
            maxLength={LIMITS.passwordMaxBytes}
            value={confirm}
            onChange={(event) => {
              setConfirm(event.target.value);
              form.clear("confirm");
            }}
            {...fieldAria(form.fieldId("confirm"), { error: form.errorOf("confirm"), hint: matches, required: true })}
          />
        </FormField>
        <SubmitButton pendingLabel="Saving…" pending={form.pending} disabled={!token}>
          Save new password
        </SubmitButton>
      </form>
      <p className={s["foot-note"]}>
        Link not working? <Link href="/forgot-password">Request a new link</Link>
      </p>
    </>
  );
}
