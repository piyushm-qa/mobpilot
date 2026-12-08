import type { Metadata } from "next";
import { AUTH_SIDE, AuthShell, BACK_HOME } from "@/components/layout/auth-shell";
import { SignInForm } from "@/features/auth/components/signin-form";

export const metadata: Metadata = {
  title: "Sign in",
  description: "Sign in to MobPilot to see your organization, projects, test runs and bugs.",
  alternates: { canonical: "/signin" },
  openGraph: { title: "Sign in · MobPilot", description: "Sign in to MobPilot to see your organization, projects, test runs and bugs.", url: "/signin", siteName: "MobPilot", type: "website" },
  twitter: { card: "summary_large_image" },
};

export default function SignInPage() {
  return (
    <AuthShell side={AUTH_SIDE.signin} back={BACK_HOME}>
      <SignInForm />
    </AuthShell>
  );
}
