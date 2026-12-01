import type { Metadata } from "next";
import { SignInForm } from "@/features/auth/components/signin-form";

export const metadata: Metadata = {
  title: "Sign in",
  description: "Sign in to your MobPilot account.",
  robots: { index: false, follow: false },
};

export default function SignInPage() {
  return <SignInForm />;
}
