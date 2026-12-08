import type { Metadata } from "next";
import { AUTH_SIDE, AuthShell, BACK_SIGNIN } from "@/components/layout/auth-shell";
import { ResetPasswordForm } from "@/features/auth/components/reset-password-form";

export const metadata: Metadata = {
  title: "Set a new password",
  robots: { index: false, follow: false },
  // The link's one-time token is in the URL fragment; never send this page's address on.
  referrer: "no-referrer",
};

export default function ResetPasswordPage() {
  return (
    <AuthShell side={AUTH_SIDE.reset} back={BACK_SIGNIN}>
      <ResetPasswordForm />
    </AuthShell>
  );
}
