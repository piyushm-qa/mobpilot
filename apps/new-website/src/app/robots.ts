import type { MetadataRoute } from "next";
import { serverEnv } from "@/lib/server/env";

/**
 * Robots rules are not access control (seo-and-metadata.md:144-148): every private route also says
 * noindex. Sign-in and sign-up are indexed (the product owner's decision, 4 Dec 2026), so people can
 * find "MobPilot sign up" and "MobPilot login".
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/account", "/api/", "/verify-email", "/forgot-password", "/reset-password"] },
    sitemap: `${serverEnv().APP_ORIGIN}/sitemap.xml`,
  };
}
