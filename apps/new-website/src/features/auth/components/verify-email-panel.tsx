"use client";

import { Button, Input } from "antd";
import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import { IconAlert, IconCheck, IconFieldMail, IconMail } from "@/components/icons";
import s from "@/components/layout/auth.module.css";
import { FormField, fieldAria } from "@/components/ui/form-field";
import { FormMessage } from "@/components/ui/form-message";
import { SubmitButton } from "@/components/ui/submit-button";
import { useActionForm } from "@/hooks/use-action-form";
import { useCooldown } from "@/hooks/use-cooldown";
import { useLengthLimit } from "@/hooks/use-length-limit";
import { takeFragmentToken } from "@/lib/client/fragment-token";
import { initialFormState, type FormState } from "@/lib/form-state";
import { cn } from "@/lib/utils";
import { EmailOnly, LIMITS } from "../schemas";
import { resendVerificationAction, verifyEmailAction } from "../server/actions";
import { ProgressSteps } from "./progress-steps";

/**
 * Verify an email address from the link in the email (`/verify-email#token=…`).
 *
 * Opening the page only reads: the token is taken from the address bar and kept in memory, and the
 * email is verified when the person presses the button. Mail scanners and link previews open every
 * link, and must not use up the one-time token (auth-and-flows.md:216-227).
 */
type Phase = "reading" | "ready" | "missing";

export function VerifyEmailPanel() {
  const [phase, setPhase] = useState<Phase>("reading");
  const token = useRef<string | null>(null);
  const [state, dispatch, pending] = useActionState(verifyEmailAction, initialFormState);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    token.current = takeFragmentToken();
    setPhase(token.current ? "ready" : "missing");
  }, []);

  useEffect(() => {
    if (state.status !== "idle") heading.current?.focus();
  }, [state.status]);

  const verify = () => {
    if (!token.current) return;
    const data = new FormData();
    data.set("token", token.current);
    startTransition(() => dispatch(data));
  };

  if (state.status === "success") {
    return (
      <>
        <ProgressSteps current={3} />
        <div className={s.state}>
          <div className={cn(s["state-icon"], s.success)}>
            <IconCheck />
          </div>
          <h1 ref={heading} tabIndex={-1}>
            Email verified
          </h1>
          <p className={s.lead}>Your email address is confirmed. Sign in to set up your organization and start your 14-day free trial.</p>
          <Button type="primary" size="large" block href="/signin?verified=1">
            Sign in
          </Button>
        </div>
      </>
    );
  }

  if (phase === "missing" || state.status === "error") {
    const networkProblem = state.code === "NETWORK_ERROR" || state.code === "TIMEOUT";
    return (
      <>
        <ProgressSteps current={2} />
        <div className={s.state}>
          <div className={cn(s["state-icon"], s.problem)}>
            <IconAlert />
          </div>
          <h1 ref={heading} tabIndex={-1}>
            {networkProblem ? "We couldn't verify your email" : "This link didn't work"}
          </h1>
          <p className={s.lead}>
            {networkProblem
              ? "We couldn't reach MobPilot. Open the link from your email again in a moment."
              : phase === "missing"
                ? "This page needs the link from your verification email. Open the link from your email again, or ask for a new one."
                : "Verification links work once and expire after 24 hours. Ask for a new one below."}
          </p>
          <ResendForm />
        </div>
      </>
    );
  }

  return (
    <>
      <ProgressSteps current={2} />
      <div className={s.state}>
        <div className={s["state-icon"]}>
          <IconMail />
        </div>
        <h1 ref={heading} tabIndex={-1}>
          Verify your email
        </h1>
        <p className={s.lead}>Confirm this is your email address to finish creating your MobPilot account.</p>
        <Button type="primary" block size="large" onClick={verify} loading={pending} disabled={phase !== "ready"}>
          {pending ? "Verifying…" : "Verify my email"}
        </Button>
      </div>
    </>
  );
}

/** Ask for a new verification link. Always answers the same way, whether or not the email has an account. */
function ResendForm() {
  const cooldown = useCooldown(60);
  // This form only appears after hydration (the token check runs in the browser), so a client
  // wrapper can start the cooldown when the send is confirmed.
  const form = useActionForm(async (previous: FormState, data: FormData) => {
    const result = await resendVerificationAction(previous, data);
    if (result.status === "success") cooldown.start();
    return result;
  }, { schema: EmailOnly });
  const emailLimit = useLengthLimit(LIMITS.emailMax);
  const sentOnce = form.state.status === "success";
  const err = form.errorOf("email") ?? (emailLimit.overLimit ? emailLimit.message : undefined);

  return (
    <form className={cn(s.form, s["form-flush"])} {...form.formProps}>
      <FormMessage tone={form.state.status === "error" && !form.state.fieldErrors ? "error" : "success"}>
        {form.state.status === "success"
          ? "If this email still needs verifying, a new link is on its way. Check your inbox."
          : form.state.status === "error" && !form.state.fieldErrors
            ? form.state.message
            : undefined}
      </FormMessage>
      <FormField id={form.fieldId("resend-email")} label="Email" required error={err}>
        <Input
          name="email"
          type="email"
          autoComplete="email"
          inputMode="email"
          prefix={<IconFieldMail />}
          placeholder="Enter the email you signed up with"
          defaultValue={form.state.values?.email}
          onChange={() => form.clear("email")}
          {...emailLimit.inputProps}
          {...fieldAria(form.fieldId("resend-email"), { error: err, required: true })}
        />
      </FormField>
      <SubmitButton pendingLabel="Sending…" pending={form.pending} disabled={cooldown.left > 0}>
        {cooldown.left > 0 ? `Send a new link (${cooldown.left}s)` : sentOnce ? "Send another link" : "Send a new link"}
      </SubmitButton>
    </form>
  );
}
