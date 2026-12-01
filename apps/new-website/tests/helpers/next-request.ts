import { vi } from "vitest";

/**
 * Stand-ins for the request APIs Server Actions and Route Handlers use: `next/headers` (cookies,
 * headers), `next/navigation` (redirect) and `next/cache` (refresh). Each test file calls
 * `vi.mock(...)` with these (see the server tests), so a test controls the incoming cookies and
 * reads what was set.
 */
export type CookieSet = { name: string; value: string; options: Record<string, unknown> };

export const requestState = {
  cookies: new Map<string, string>(),
  set: [] as CookieSet[],
  headers: new Headers({ "x-forwarded-for": "203.0.113.7", "user-agent": "vitest" }),
};

export function resetRequest(cookies: Record<string, string> = {}) {
  requestState.cookies = new Map(Object.entries(cookies));
  requestState.set = [];
  requestState.headers = new Headers({ "x-forwarded-for": "203.0.113.7", "user-agent": "vitest" });
}

/** The cookie store `cookies()` returns: reads the request's cookies, records every set. */
export const cookieJar = {
  get: (name: string) => {
    const value = requestState.cookies.get(name);
    return value === undefined ? undefined : { name, value };
  },
  set: (name: string, value: string, options: Record<string, unknown> = {}) => {
    requestState.set.push({ name, value, options });
    requestState.cookies.set(name, value);
  },
};

export const nextHeadersMock = () => ({
  cookies: async () => cookieJar,
  headers: async () => requestState.headers,
});

/** redirect() throws, as it does in Next.js; the test reads the target from the error. */
export class RedirectSignal extends Error {
  constructor(readonly url: string) {
    super(`NEXT_REDIRECT ${url}`);
  }
}

export const nextNavigationMock = () => ({
  redirect: (url: string) => {
    throw new RedirectSignal(url);
  },
});

export const refreshMock = vi.fn();
export const nextCacheMock = () => ({ refresh: refreshMock });

/** Runs a Server Action and returns its state, or the URL it redirected to. */
export async function runAction<T>(fn: () => Promise<T>): Promise<{ state?: T; redirectedTo?: string }> {
  try {
    return { state: await fn() };
  } catch (error) {
    if (error instanceof RedirectSignal) return { redirectedTo: error.url };
    throw error;
  }
}

export function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}
