import type { Metadata } from "next";
import { VerifyEmailPanel } from "@/features/auth/components/verify-email-panel";

export const metadata: Metadata = {
  title: "Verify your email",
  robots: { index: false, follow: false },
  // The link's one-time token is in the URL fragment; never send this page's address on.
  referrer: "no-referrer",
};

export default function VerifyEmailPage() {
  return <VerifyEmailPanel />;
}
