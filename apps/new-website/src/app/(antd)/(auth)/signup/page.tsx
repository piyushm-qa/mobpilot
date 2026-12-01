import type { Metadata } from "next";
import { SignUpFlow } from "@/features/auth/components/signup-flow";

export const metadata: Metadata = {
  title: "Start your free trial",
  description: "Create a MobPilot account and start a 14-day free trial.",
  robots: { index: false, follow: false },
};

export default function SignUpPage() {
  return <SignUpFlow />;
}
