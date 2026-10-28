/** Fan-out of values to SSE subscribers, keyed by channel (session id, run id…). */
export class Hub<T> {
  private readonly subs = new Map<string, Set<(v: T) => void>>();

  publish(channel: string, value: T): void {
    for (const fn of this.subs.get(channel) ?? []) {
      try { fn(value); } catch { /* subscriber gone */ }
    }
  }

  subscribe(channel: string, fn: (v: T) => void): () => void {
    let set = this.subs.get(channel);
    if (!set) { set = new Set(); this.subs.set(channel, set); }
    set.add(fn);
    return () => {
      set!.delete(fn);
      if (set!.size === 0) this.subs.delete(channel);
    };
  }

  /** Async iterator over a channel; ends when `signal` aborts. */
  async *iterate(channel: string, signal: AbortSignal): AsyncGenerator<T> {
    const queue: T[] = [];
    let wake: (() => void) | null = null;
    const off = this.subscribe(channel, (v) => { queue.push(v); wake?.(); });
    const onAbort = (): void => wake?.();
    signal.addEventListener('abort', onAbort);
    try {
      while (!signal.aborted) {
        if (queue.length === 0) await new Promise<void>((r) => { wake = r; });
        wake = null;
        while (queue.length) yield queue.shift()!;
      }
    } finally {
      off();
      signal.removeEventListener('abort', onAbort);
    }
  }
}
