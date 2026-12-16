// Minimal query cache: components read with useQuery(key, fetcher); writes and
// server events call invalidate(prefix) to refetch every matching key.
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';

interface Entry {
  data?: unknown;
  error?: Error;
  loading: boolean;
  fetcher?: () => Promise<unknown>;
  inflight?: Promise<void>;
  version: number;
}

const cache = new Map<string, Entry>();
const listeners = new Map<string, Set<() => void>>();

function entry(key: string): Entry {
  let e = cache.get(key);
  if (!e) { e = { loading: false, version: 0 }; cache.set(key, e); }
  return e;
}

function notify(key: string): void {
  const e = cache.get(key);
  if (e) e.version++;
  for (const l of listeners.get(key) ?? []) l();
}

/** Same content: a refetch that brings nothing new keeps the old object, so nothing re-renders. */
function sameData(a: unknown, b: unknown): boolean {
  try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; }
}

async function load(key: string): Promise<void> {
  const e = entry(key);
  if (!e.fetcher) return;
  if (e.inflight) return e.inflight;
  // A refresh of data already on screen (polls, invalidations) is silent unless the data changed:
  // re-rendering big pages twice per poll for identical data made the app lag.
  const background = e.data !== undefined && !e.error;
  let changed = !background;
  e.loading = true;
  if (!background) notify(key);
  e.inflight = e.fetcher().then(
    (d) => { if (!background || !sameData(e.data, d)) { e.data = d; changed = true; } e.error = undefined; },
    (err: unknown) => { e.error = err instanceof Error ? err : new Error(String(err)); changed = true; },
  ).finally(() => {
    e.loading = false;
    e.inflight = undefined;
    if (changed) notify(key);
  });
  return e.inflight;
}

/** Refetches every cached key equal to or starting with `prefix` (keys are "/"-separated). */
export function invalidate(prefix: string): void {
  for (const key of cache.keys()) {
    if (key === prefix || key.startsWith(`${prefix}/`) || key.startsWith(`${prefix}?`)) {
      if ((listeners.get(key)?.size ?? 0) > 0) void load(key);
      else cache.delete(key);
    }
  }
}

/** Optimistic local update of a cached value. */
export function setQueryData<T>(key: string, fn: (prev: T | undefined) => T): void {
  const e = entry(key);
  e.data = fn(e.data as T | undefined);
  notify(key);
}

export interface QueryResult<T> {
  data: T | undefined;
  error: Error | undefined;
  loading: boolean;
  refetch: () => Promise<void>;
}

export function useQuery<T>(key: string | null, fetcher: () => Promise<T>, opts: { pollMs?: number } = {}): QueryResult<T> {
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const sub = useCallback((cb: () => void) => {
    if (!key) return () => {};
    let set = listeners.get(key);
    if (!set) { set = new Set(); listeners.set(key, set); }
    set.add(cb);
    return () => { set!.delete(cb); };
  }, [key]);
  useSyncExternalStore(sub, () => (key ? entry(key).version : -1));

  useEffect(() => {
    if (!key) return;
    const e = entry(key);
    e.fetcher = () => fetcherRef.current();
    // A polled query shows something that changes on its own (a running pass): a copy cached by a page
    // seen earlier may be long out of date, so it is fetched again on mount, not only when missing.
    if ((e.data === undefined || opts.pollMs) && !e.inflight) void load(key);
    if (!opts.pollMs) return;
    // Polls pause while the window is hidden; coming back refreshes at once instead of at the next tick.
    const tick = (): void => { if (!document.hidden) void load(key); };
    const t = setInterval(tick, opts.pollMs);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', tick); };
  }, [key, opts.pollMs]);

  const e = key ? entry(key) : undefined;
  return {
    data: e?.data as T | undefined,
    error: e?.error,
    loading: !!e && (e.loading || (e.data === undefined && !e.error)),
    refetch: () => (key ? load(key) : Promise.resolve()),
  };
}

/** Refetches everything that is on screen and drops the rest (after a reconnect). */
export function invalidateAll(): void {
  for (const key of [...cache.keys()]) {
    if ((listeners.get(key)?.size ?? 0) > 0) void load(key);
    else cache.delete(key);
  }
}
