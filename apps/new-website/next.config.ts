import type { NextConfig } from "next";

/**
 * Production decisions (deployment-and-config.md:40-42): each key below is verified on
 * `next build && next start`, not on `next dev`.
 *
 * next.config is the one place outside src/lib/server/env.ts that reads process.env: it runs at
 * build time, before the server env module exists.
 */
const isDev = process.env.NODE_ENV === "development";
/** HTTPS-only headers apply when the site is served over HTTPS, not merely built for production. */
const httpsOrigin = (process.env.APP_ORIGIN ?? "").startsWith("https://");

/**
 * One static Content-Security-Policy for every route (accepted decision, see README):
 * - A nonce CSP would make every page render per request, and Next.js documents it as
 *   incompatible with Partial Prerendering, which this app uses. So scripts need 'unsafe-inline'
 *   for Next.js's inline bootstrap scripts, and styles need it for Ant Design's CSS-in-JS.
 * - connect-src 'self' makes "the browser never calls the API" a rule the browser enforces:
 *   every request goes to this site's own server.
 */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  ...(httpsOrigin ? ["upgrade-insecure-requests"] : []),
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ...(httpsOrigin ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }] : []),
];

/** Pages that read a token from the URL fragment never send a Referer (auth-and-flows.md:221-223). */
const tokenPages = ["/verify-email", "/reset-password"];

/** The old static site's addresses, still in emails already sent: 308 keeps the #token fragment. */
const legacyPages = ["signup", "signin", "verify-email", "forgot-password", "reset-password", "account", "terms", "privacy"];

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  deploymentId: process.env.DEPLOYMENT_ID || undefined,
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  images: { qualities: [60, 75, 85] },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // Later entries win for the same key.
      ...tokenPages.map((source) => ({ source, headers: [{ key: "Referrer-Policy", value: "no-referrer" }] })),
    ];
  },
  async redirects() {
    return [
      { source: "/index.html", destination: "/", permanent: true },
      ...legacyPages.map((page) => ({ source: `/${page}.html`, destination: `/${page}`, permanent: true })),
    ];
  },
};

export default nextConfig;
