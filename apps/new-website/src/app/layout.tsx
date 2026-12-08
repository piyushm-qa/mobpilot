import type { Metadata, Viewport } from "next";
import { JetBrains_Mono, Manrope } from "next/font/google";
import { serverEnv } from "@/lib/server/env";
import "@/styles/globals.css";

/**
 * Root layout: <html>, fonts and global styles only. No providers here, so the landing page stays
 * free of Ant Design; antd's provider lives in app/(antd)/layout.tsx.
 * Fonts: at most two families, self-hosted by next/font (performance.md:306-308). The MobPilot Design
 * System uses Manrope for everything and JetBrains Mono only for code, logs, IDs and durations.
 */
const manrope = Manrope({ subsets: ["latin"], variable: "--font-manrope", display: "swap" });
const jetbrains = JetBrains_Mono({ subsets: ["latin"], weight: ["500", "600"], variable: "--font-jetbrains", display: "swap" });

export async function generateMetadata(): Promise<Metadata> {
  return {
    metadataBase: new URL(serverEnv().APP_ORIGIN),
    title: { default: "MobPilot", template: "%s · MobPilot" },
    applicationName: "MobPilot",
    description: "AI testing and release reporting for QA teams.",
  };
}

export const viewport: Viewport = {
  themeColor: "#f7f6fb",
  colorScheme: "light",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${manrope.variable} ${jetbrains.variable}`}>
      <head>
        {/* Cascade layer order, declared before any stylesheet (see styles/globals.css). */}
        <style>{"@layer theme, base, antd, components, utilities;"}</style>
      </head>
      <body>{children}</body>
    </html>
  );
}
