"use client";

import { Input } from "antd";
import Link from "next/link";
import { useEffect, useRef } from "react";
import { IconFieldMail, IconMail } from "@/components/icons";
import s from "@/components/layout/auth.module.css";
import { FormField, fieldAria } from "@/components/ui/form-field";
import { FormMessage } from "@/components/ui/form-message";
import { SubmitButton } from "@/components/ui/submit-button";
import { useActionForm } from "@/hooks/use-action-form";
import { useLengthLimit } from "@/hooks/use-length-limit";
import { EmailOnly, LIMITS } from "../schemas";
import { forgotPasswordAction } from "../server/actions";

/**
 * Forgot password: ask for a reset link. The answer is the same whether or not the email has an
 * account (no enumeration), so the confirmation says "if".
 */
export function ForgotPasswordFlow() {
  const form = useActionForm(forgotPasswordAction, { schema: EmailOnly });
  const emailLimit = useLengthLimit(LIMITS.emailMax);
  const heading = useRef<HTMLHeadingElement>(null);
  const sent = form.state.status === "success";

  useEffect(() => {
    if (sent) heading.current?.focus();
  }, [sent]);

  if (sent) {
    return (
      <div className={s.state}>
        <div className={s["state-icon"]}>
          <IconMail />
        </div>
        <h1 ref={heading} tabIndex={-1}>
          Check your email
        </h1>
        <p className={s.lead}>
          If <strong>{form.state.values?.email}</strong> has a MobPilot account, we sent it a link to reset your password. The link works once and
          expires in 60 minutes.
        </p>
        <p className={s["foot-note"]}>
          <Link href="/signin">Back to sign in</Link>
        </p>
      </div>
    );
  }

  const err = form.errorOf("email") ?? (emailLimit.overLimit ? emailLimit.message : undefined);
  return (
    <>
      <div>
        <h1>Reset your password</h1>
        <p className={s.lead}>Enter the email you use for MobPilot and we&apos;ll send you a link to set a new password.</p>
      </div>
      <form className={s.form} {...form.formProps}>
        <FormMessage tone="error">{form.state.status === "error" && !form.state.fieldErrors ? form.state.message : undefined}</FormMessage>
        <FormField id={form.fieldId("email")} label="Email" required error={err}>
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
            {...fieldAria(form.fieldId("email"), { error: err, required: true })}
          />
        </FormField>
        <SubmitButton pendingLabel="Sending…" pending={form.pending}>
          Send reset link
        </SubmitButton>
      </form>
      <p className={s["foot-note"]}>
        Remembered it? <Link href="/signin">Back to sign in</Link>
      </p>
    </>
  );
}
