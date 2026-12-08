import type { Metadata } from "next";
import { AUTH_SIDE, AuthShell, BACK_HOME } from "@/components/layout/auth-shell";
import { SignUpFlow } from "@/features/auth/components/signup-flow";

export const metadata: Metadata = {
  title: "Start your free trial",
  description: "Create a MobPilot account and start a 14-day free trial. MobPilot tests your app on your own devices and files bugs with screenshots and video.",
  alternates: { canonical: "/signup" },
  openGraph: {
    title: "Start your free trial · MobPilot",
    description: "Create a MobPilot account and start a 14-day free trial. MobPilot tests your app on your own devices and files bugs with screenshots and video.",
    url: "/signup",
    siteName: "MobPilot",
    type: "website",
  },
  twitter: { card: "summary_large_image" },
};

export default function SignUpPage() {
  return (
    <AuthShell side={AUTH_SIDE.signup} back={BACK_HOME}>
      <SignUpFlow />
    </AuthShell>
  );
}
