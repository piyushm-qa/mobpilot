import "@testing-library/jest-dom/vitest";

/**
 * Test environment for unit and component tests.
 * - Server modules read their configuration once (lib/server/env.ts), so it is set here, before
 *   any test imports them. The API is never reached: tests mock it at the network edge with MSW.
 * - jsdom lacks matchMedia, which Ant Design uses for responsive props.
 */
process.env.BACKEND_URL = "http://api.test";
process.env.APP_ORIGIN = "http://localhost:3000";
process.env.COOKIE_SECURE = "false";
process.env.WEBSITE_TRUST_PROXY_HOPS = "0";
process.env.BACKEND_TIMEOUT_MS = "2000";

if (typeof window !== "undefined" && !window.matchMedia) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }),
  });
}
