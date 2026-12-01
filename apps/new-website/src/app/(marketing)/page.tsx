import type { Metadata } from "next";
import { Hero, PilotSection, PlansSection, QuestionsSection, WorkflowSection, WorkspaceSection } from "@/features/marketing/components/landing-sections";
import s from "@/features/marketing/components/landing.module.css";
import { SiteFooter, SiteHeader } from "@/features/marketing/components/site-header";

const title = "MobPilot | AI testing and release reporting for QA teams";

export const metadata: Metadata = {
  title: { absolute: title },
  description:
    "See how MobPilot tests Android apps and websites, captures release evidence, and fits your QA team. Explore the planned SaaS workspace and build a pilot brief.",
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    siteName: "MobPilot",
    title,
    description: "Follow a requirement from test case to bug report. Explore team roles, proposed subscriptions, and a pilot for your own release.",
  },
  twitter: { card: "summary" },
};

/** The landing page: Server Components, Tailwind and CSS only; no Ant Design. */
export default function LandingPage() {
  return (
    <div className={s.root} id="top">
      <a className={s.skip} href="#main">
        Skip to content
      </a>
      <SiteHeader />
      <main id="main">
        <Hero />
        <WorkflowSection />
        <WorkspaceSection />
        <PlansSection />
        <QuestionsSection />
        <PilotSection />
      </main>
      <SiteFooter />
    </div>
  );
}
