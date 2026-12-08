import type { MetadataRoute } from "next";
import { serverEnv } from "@/lib/server/env";

/** The indexable pages: the landing page, sign-up and sign-in. The other account pages are noindex. */
export default function sitemap(): MetadataRoute.Sitemap {
  const origin = serverEnv().APP_ORIGIN;
  return [
    { url: `${origin}/`, changeFrequency: "monthly", priority: 1 },
    { url: `${origin}/signup`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${origin}/signin`, changeFrequency: "yearly", priority: 0.5 },
  ];
}
