import type { MetadataRoute } from "next";
import { serverEnv } from "@/lib/server/env";

/** Only the public landing page; account pages are noindex. */
export default function sitemap(): MetadataRoute.Sitemap {
  return [{ url: `${serverEnv().APP_ORIGIN}/`, changeFrequency: "monthly", priority: 1 }];
}
