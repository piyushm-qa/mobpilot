/**
 * Work that runs after the answer is sent: emails, mostly. Public routes use it so they answer in the
 * same time whatever the account's state (no enumeration by timing).
 *
 * Supabase keeps the function alive for promises handed to EdgeRuntime.waitUntil, up to the
 * function's wall-clock limit.
 */

declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void } | undefined;

/** Runs `task` after the current request has answered. Never throws; failures are logged. */
export const runAfterResponse = (task: () => Promise<unknown>, label = "task"): Promise<void> => {
  const promise = new Promise<void>((resolve) => setTimeout(resolve, 0))
    .then(task)
    .then(
      () => undefined,
      (error: unknown) => console.error(`[after-response] ${label} failed:`, error),
    );
  try {
    if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(promise);
  } catch (error) {
    console.error("[after-response] waitUntil is not available:", error);
  }
  return promise;
};

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
