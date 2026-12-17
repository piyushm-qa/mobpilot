import { AsyncLocalStorage } from "async_hooks";

/**
 * Work that runs right after the answer is sent: emails, mostly. Public routes use it so they answer
 * in the same time whatever the account's state (no enumeration by timing).
 *
 * On Vercel a function may be frozen once its response is sent, so the promise is handed to
 * `waitUntil` (@vercel/functions), which keeps the function alive until it settles (at most the
 * function's own time limit). Elsewhere it simply runs on the next turn of the event loop.
 */

const inside = new AsyncLocalStorage<true>();
const inFlight = new Set<Promise<void>>();

let waitUntil: ((promise: Promise<unknown>) => void) | null | undefined;
const vercelWaitUntil = () => {
  if (waitUntil !== undefined) return waitUntil;
  waitUntil = null;
  if (process.env.VERCEL) {
    try {
      waitUntil = require("@vercel/functions").waitUntil;
    } catch (error) {
      console.error("[after-response] @vercel/functions is missing; background work may be cut short:", error);
    }
  }
  return waitUntil;
};

/** Runs `task` after the current request has answered. Never throws; failures are logged. */
export const runAfterResponse = (task: () => Promise<unknown>, label = "task"): Promise<void> => {
  const promise = new Promise<void>((resolve) => setImmediate(resolve))
    .then(() => inside.run(true, task))
    .then(
      () => undefined,
      (error: unknown) => console.error(`[after-response] ${label} failed:`, error)
    );
  inFlight.add(promise);
  void promise.finally(() => inFlight.delete(promise));
  vercelWaitUntil()?.(promise);
  return promise;
};

/** True inside a task started by runAfterResponse (its awaits run in the same background job). */
export const insideAfterResponse = (): boolean => inside.getStore() === true;

/** Waits until every background task has settled, including ones they start (tests, shutdown). */
export const settleAfterResponse = async (): Promise<void> => {
  while (inFlight.size) await Promise.all([...inFlight]);
};
