/**
 * Marketing shell. The landing page has no per-user data, so its whole route must stay static:
 * `ensureStatic` fails the build if a later change adds request-time rendering here
 * (rendering-and-caching.md:248-251).
 */
export const ensureStatic = "navigation";

export default function MarketingLayout({ children }: LayoutProps<"/">) {
  return children;
}
