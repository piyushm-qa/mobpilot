import type { Metadata } from "next";
import { PRIVACY } from "@/features/legal/content";
import { LegalPage } from "@/features/legal/components/legal-page";

// A draft with placeholders still to fill: kept out of search engines until legal review.
export const metadata: Metadata = {
  title: "Privacy policy",
  description: "How MobPilot collects, uses and protects personal data, the cookies it uses, and your rights.",
  alternates: { canonical: "/privacy" },
  robots: { index: false, follow: true },
};

export default function PrivacyPage() {
  return <LegalPage doc={PRIVACY} other={{ href: "/terms", label: "Terms of service" }} />;
}
