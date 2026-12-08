import type { Metadata } from "next";
import { AUTH_SIDE, AuthShell, BACK_SIGNIN } from "@/components/layout/auth-shell";
import { ForgotPasswordFlow } from "@/features/auth/components/forgot-password-flow";

export const metadata: Metadata = {
  title: "Reset your password",
  description: "Request a MobPilot password reset link.",
  robots: { index: false, follow: false },
};

export default function ForgotPasswordPage() {
  return (
    <AuthShell side={AUTH_SIDE.forgot} back={BACK_SIGNIN}>
      <ForgotPasswordFlow />
    </AuthShell>
  );
}
