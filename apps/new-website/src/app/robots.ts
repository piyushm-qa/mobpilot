import type { MetadataRoute } from "next";
import { serverEnv } from "@/lib/server/env";

/** Robots rules are not access control (seo-and-metadata.md:144-148): every private route also says noindex. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/account", "/api/", "/signin", "/signup", "/verify-email", "/forgot-password", "/reset-password"] },
    sitemap: `${serverEnv().APP_ORIGIN}/sitemap.xml`,
  };
}
