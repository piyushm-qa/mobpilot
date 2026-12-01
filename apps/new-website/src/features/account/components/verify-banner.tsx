"use client";

import { Alert, Button } from "antd";
import { useState, useTransition } from "react";
import { useCooldown } from "@/hooks/use-cooldown";
import type { FormState } from "@/lib/form-state";
import { resendAccountVerificationAction } from "../server/actions";
import s from "./account.module.css";

/**
 * Shown until the email is verified: creating an organization needs a verified email (BR-06).
 * The link goes to the signed-in user's own address; the server reads it, not the browser.
 */
export function VerifyBanner() {
  const [result, setResult] = useState<FormState | null>(null);
  const [sending, startSending] = useTransition();
  const cooldown = useCooldown(60);

  const send = () =>
    startSending(async () => {
      cooldown.start();
      setResult(await resendAccountVerificationAction());
    });

  return (
    <Alert
      className={s.banner}
      type="info"
      role="none"
      title="Verify your email to create an organization."
      description={
        <div className="grid gap-2">
          <p className="m-0">Open the link we emailed you. No email? We can send a new one.</p>
          <div>
            <Button size="small" onClick={send} loading={sending} disabled={cooldown.left > 0}>
              {cooldown.left > 0 ? `Send the link again (${cooldown.left}s)` : "Send the link again"}
            </Button>
          </div>
          <p className="m-0" role="status">
            {result?.status === "success" ? "A new link is on its way. Check your inbox." : result?.status === "error" ? result.message : null}
          </p>
        </div>
      }
    />
  );
}
