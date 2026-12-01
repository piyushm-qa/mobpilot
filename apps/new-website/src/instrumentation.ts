import type { Instrumentation } from "next";

/** Fail fast at start-up on a bad configuration, instead of on the first request. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { serverEnv } = await import("@/lib/server/env");
    serverEnv();
  }
}

/**
 * Server errors: route and kind only. Never request bodies, cookies or tokens (deployment-and-config.md:179-186).
 */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  const name = error instanceof Error ? error.name : "Error";
  const digest = (error as { digest?: string } | null)?.digest ?? "";
  console.error(`[request-error] ${request.method} ${request.path} (${context.routeType}, ${context.routerKind}) ${name} ${digest}`.trim());
};
