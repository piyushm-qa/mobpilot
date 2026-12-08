import type { Metadata } from "next";
import { LandingPreloader } from "@/features/marketing/components/preloader";
import { FaqAndTabs } from "@/features/marketing/landing/client/faq-and-tabs";
import { Funnel } from "@/features/marketing/landing/client/funnel";
import { HeroSignup } from "@/features/marketing/landing/client/hero-signup";
import { Reveals } from "@/features/marketing/landing/client/reveals";
import { ScrollUi } from "@/features/marketing/landing/client/scroll-ui";
import { SmoothScroll } from "@/features/marketing/landing/client/smooth-scroll";
import { TypingDemos } from "@/features/marketing/landing/client/typing-demos";
import { BetaSection } from "@/features/marketing/landing/sections/beta";
import { FaqSection } from "@/features/marketing/landing/sections/faq";
import { FeaturesSection } from "@/features/marketing/landing/sections/features";
import { HeroSection } from "@/features/marketing/landing/sections/hero";
import { HowSection } from "@/features/marketing/landing/sections/how";
import { IntegrationsSection } from "@/features/marketing/landing/sections/integrations";
import { OnePlaceSection } from "@/features/marketing/landing/sections/one-place";
import { PlatformSection } from "@/features/marketing/landing/sections/platform";
import { PricingSection } from "@/features/marketing/landing/sections/pricing";
import { RolesSection } from "@/features/marketing/landing/sections/roles";
import { SecuritySection } from "@/features/marketing/landing/sections/security";
import { SiteFooter } from "@/features/marketing/landing/sections/site-footer";
import { SiteHeader } from "@/features/marketing/landing/sections/site-header";
import { LandingSprite } from "@/features/marketing/landing/sections/sprite";
// The V2 landing's styles, scoped under .mp-landing (global CSS, so the same class names as V2 work).
import "@/features/marketing/landing/landing-v2.css";

const title = "MobPilot: every requirement tested, with proof attached";
const description =
  "MobPilot is an AI QA agent that reads your requirements, tests your Android app or website on your own devices and hands back test cases, scripts and bugs with evidence.";

export const metadata: Metadata = {
  title: { absolute: title },
  description,
  alternates: { canonical: "/" },
  openGraph: { type: "website", siteName: "MobPilot", title, description, url: "/" },
  twitter: { card: "summary_large_image" },
};

/**
 * The landing page (V2, the live design), ported from apps/website/index.html: Server Component
 * sections with the same markup, plus small client components that add the behaviour once the page
 * has hydrated. No Ant Design here (tests/unit/source-rules.test.ts).
 */
export default function LandingPage() {
  return (
    <div className="mp-landing">
      <LandingPreloader />
      <a className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-white focus:px-4 focus:py-2" href="#funnel-panel">
        Skip to content
      </a>
      <LandingSprite />
      <SiteHeader />
      <main className="page" id="top">
        <HeroSection />
        <OnePlaceSection />
        <HowSection />
        <PlatformSection />
        <FeaturesSection />
        <IntegrationsSection />
        <RolesSection />
        <SecuritySection />
        <PricingSection />
        <FaqSection />
        <BetaSection />
        <SiteFooter />
      </main>
      <SmoothScroll />
      <ScrollUi />
      <HeroSignup />
      <Reveals />
      <TypingDemos />
      <FaqAndTabs />
      <Funnel />
    </div>
  );
}
