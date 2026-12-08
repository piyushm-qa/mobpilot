"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => undefined;

/**
 * False during server rendering and hydration, true afterwards. For controls that only work with
 * JavaScript and stay hidden until it runs (progressive enhancement), without setState in an effect.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false
  );
}

/** The browser's IANA time zone after hydration; "" on the server, so both render the same markup. */
export function useBrowserTimeZone(): string {
  return useSyncExternalStore(
    subscribe,
    () => Intl.DateTimeFormat().resolvedOptions().timeZone ?? "",
    () => ""
  );
}

/**
 * A query parameter after hydration; "" on the server and during hydration, so a static page renders
 * the same markup and needs no Suspense boundary for useSearchParams (signup's ?email= prefill).
 */
export function useSearchParamAfterHydration(name: string): string {
  return useSyncExternalStore(
    subscribe,
    () => new URLSearchParams(window.location.search).get(name) ?? "",
    () => ""
  );
}
