import type { Metadata } from "next";
import { TERMS } from "@/features/legal/content";
import { LegalPage } from "@/features/legal/components/legal-page";

// A draft with placeholders still to fill: kept out of search engines until legal review.
export const metadata: Metadata = {
  title: "Terms of service",
  description: "The terms of service for MobPilot: accounts, the free trial and plans, your content, AI features and acceptable use.",
  alternates: { canonical: "/terms" },
  robots: { index: false, follow: true },
};

export default function TermsPage() {
  return <LegalPage doc={TERMS} other={{ href: "/privacy", label: "Privacy policy" }} />;
}
