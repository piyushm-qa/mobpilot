"use client";

import { startTransition, useActionState } from "react";
import s from "@/components/layout/auth.module.css";
import { FormMessage } from "@/components/ui/form-message";
import { useCooldown } from "@/hooks/use-cooldown";
import { initialFormState } from "@/lib/form-state";
import { resendVerificationAction } from "../server/actions";

const COOLDOWN_SECONDS = 60;

/**
 * "No email after a few minutes? Send a new link." for a known email address. After each send the
 * button waits 60 s. That wait is display only: the API applies its own cooldown, silently.
 */
export function ResendLink({ email, onSent }: { email: string; onSent?: () => void }) {
  const [state, dispatch, pending] = useActionState(resendVerificationAction, initialFormState);
  const cooldown = useCooldown(COOLDOWN_SECONDS);

  const send = () => {
    const data = new FormData();
    data.set("email", email);
    cooldown.start();
    onSent?.();
    startTransition(() => dispatch(data));
  };

  const message =
    state.status === "success"
      ? "If this email still needs verifying, a new link is on its way."
      : state.status === "error"
        ? state.message
        : undefined;

  return (
    <>
      <FormMessage tone={state.status === "error" ? "error" : "success"}>{message}</FormMessage>
      <p className={s["foot-note"]}>
        No email after a few minutes?{" "}
        <button className={s["link-button"]} type="button" onClick={send} disabled={pending || cooldown.left > 0}>
          {cooldown.left > 0 ? `Send a new link (${cooldown.left}s)` : "Send a new link"}
        </button>
      </p>
    </>
  );
}
