/**
 * Test-inbox redirect for outgoing email (MAIL_REDIRECT_TO).
 *
 * While MobPilot is in testing, every email (sign-up verification, OTP, password reset, invites,
 * project and bug notifications) can be sent to one inbox instead of its real recipient, so the
 * team can see exactly what users would get without mailing them. The real recipients stay
 * visible in the subject and in X-Original-To / X-Original-Cc headers. CC is dropped so that no
 * real address is copied while the redirect is on.
 *
 * Pure function: no I/O, so it is unit-tested directly (tests/mail.test.ts).
 */
export interface MailAddressing {
  to: string;
  cc?: string;
  subject: string;
}

export interface RedirectedMail extends MailAddressing {
  headers: Record<string, string>;
}

/** Removes CR and LF so a value can never start a new mail header. */
export const oneLine = (value: string): string => String(value ?? "").replace(/[\r\n]+/g, " ").trim();

export const redirectMail = (mail: MailAddressing, redirectTo?: string | null): RedirectedMail => {
  const target = oneLine(redirectTo ?? "");
  const subject = oneLine(mail.subject);
  if (!target) return { to: mail.to, cc: mail.cc || undefined, subject, headers: {} };

  const originalTo = oneLine(mail.to);
  const headers: Record<string, string> = { "X-Original-To": originalTo };
  if (mail.cc) headers["X-Original-Cc"] = oneLine(mail.cc);
  return { to: target, cc: undefined, subject: `[To: ${originalTo}] ${subject}`, headers };
};
