import type { Metadata, Viewport } from "next";
import { Inter, Plus_Jakarta_Sans } from "next/font/google";
import { serverEnv } from "@/lib/server/env";
import "@/styles/globals.css";

/**
 * Root layout: <html>, fonts and global styles only. No providers here, so the landing page stays
 * free of Ant Design; antd's provider lives in app/(antd)/layout.tsx.
 * Fonts: at most two families, self-hosted by next/font (performance.md:306-308).
 */
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
const jakarta = Plus_Jakarta_Sans({ subsets: ["latin"], variable: "--font-jakarta", display: "swap" });

export async function generateMetadata(): Promise<Metadata> {
  return {
    metadataBase: new URL(serverEnv().APP_ORIGIN),
    title: { default: "MobPilot", template: "%s · MobPilot" },
    applicationName: "MobPilot",
    description: "AI testing and release reporting for QA teams.",
  };
}

export const viewport: Viewport = {
  themeColor: "#ffffff",
  colorScheme: "light",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${inter.variable} ${jakarta.variable}`}>
      <head>
        {/* Cascade layer order, declared before any stylesheet (see styles/globals.css). */}
        <style>{"@layer theme, base, antd, components, utilities;"}</style>
      </head>
      <body>{children}</body>
    </html>
  );
}
