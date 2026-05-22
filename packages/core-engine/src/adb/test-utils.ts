import type { AdbRunner } from './exec';

export interface FakeRoute {
  match: (args: string[]) => boolean;
  out: string | Buffer;
}

/** Builds an AdbRunner that returns canned output for matching arg lists. */
export function fakeRunner(routes: FakeRoute[]): AdbRunner {
  return async (args: string[]): Promise<Buffer> => {
    const route = routes.find((r) => r.match(args));
    if (!route) throw new Error(`fakeRunner: no route for ${args.join(' ')}`);
    return typeof route.out === 'string' ? Buffer.from(route.out, 'utf8') : route.out;
  };
}

/** Matches when every fragment appears in the arg list, in order. */
export function argsInclude(...fragments: string[]) {
  return (args: string[]): boolean => {
    let i = 0;
    for (const a of args) if (a === fragments[i]) i++;
    return i === fragments.length;
  };
}

/** Collects the first `n` items from an async iterable, then stops it. */
export async function take<T>(source: AsyncIterable<T>, n: number): Promise<T[]> {
  const out: T[] = [];
  if (n <= 0) return out;
  for await (const item of source) {
    out.push(item);
    if (out.length >= n) break;
  }
  return out;
}
