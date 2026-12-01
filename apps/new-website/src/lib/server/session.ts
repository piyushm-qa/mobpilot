import "server-only";
import { cookies } from "next/headers";
import { serverEnv } from "./env";

/**
 * The session this server holds for the browser (the API's `web_bff` client).
 *
 * - `mp_at`: the API's 15-minute access token. It leaves the browser a minute early, so the proxy
 *   refreshes before the API would reject it.
 * - `mp_rt`: the refresh token, rotated on every refresh.
 * - `mp_se`: a 30-second marker set by /api/session/end, so a session that keeps failing ends
 *   instead of looping.
 *
 * All three are httpOnly, SameSite=Lax and Path=/. With COOKIE_SECURE they are also Secure and
 * carry the __Host- prefix (HTTPS only, no Domain). The browser never reads a token
 * (auth-and-security.md:103-113).
 */
export const ACCESS_EARLY_EXPIRY_SEC = 60;
/** The API's sliding refresh window (new_api AUTH.refreshSlidingDays). The API stays the authority. */
export const REFRESH_MAX_AGE_SEC = 30 * 24 * 60 * 60;
const END_MARKER_MAX_AGE_SEC = 30;

export type SessionTokens = { accessToken: string; accessExpiresInSec: number; refreshToken: string };

export type CookieOptions = { httpOnly: true; secure: boolean; sameSite: "lax"; path: "/"; maxAge: number };

/** The `set` that both `cookies()` and `NextResponse.cookies` provide. */
export interface CookieWriter {
  set(name: string, value: string, options: CookieOptions): unknown;
}

export function sessionCookieNames() {
  const prefix = serverEnv().COOKIE_SECURE ? "__Host-" : "";
  return { access: `${prefix}mp_at`, refresh: `${prefix}mp_rt`, ended: `${prefix}mp_se` } as const;
}

function options(maxAge: number): CookieOptions {
  return { httpOnly: true, secure: serverEnv().COOKIE_SECURE, sameSite: "lax", path: "/", maxAge };
}

export function writeSessionCookies(jar: CookieWriter, tokens: SessionTokens): void {
  const names = sessionCookieNames();
  const accessMaxAge = Math.max(30, tokens.accessExpiresInSec - ACCESS_EARLY_EXPIRY_SEC);
  jar.set(names.access, tokens.accessToken, options(accessMaxAge));
  jar.set(names.refresh, tokens.refreshToken, options(REFRESH_MAX_AGE_SEC));
  jar.set(names.ended, "", options(0));
}

export function clearSessionCookies(jar: CookieWriter): void {
  const names = sessionCookieNames();
  for (const name of [names.access, names.refresh, names.ended]) jar.set(name, "", options(0));
}

export function markSessionEndAttempt(jar: CookieWriter): void {
  jar.set(sessionCookieNames().ended, "1", options(END_MARKER_MAX_AGE_SEC));
}

/** Tokens of the current request, including cookies the proxy set for it. A deleted cookie reads as "". */
export async function readSessionCookies(): Promise<{ accessToken?: string; refreshToken?: string; endAttempted: boolean }> {
  const jar = await cookies();
  const names = sessionCookieNames();
  return {
    accessToken: jar.get(names.access)?.value || undefined,
    refreshToken: jar.get(names.refresh)?.value || undefined,
    endAttempted: Boolean(jar.get(names.ended)?.value),
  };
}

/** Where a page goes when the API says its session is no longer valid. */
export function sessionEndPath(next: string): string {
  return `/api/session/end?next=${encodeURIComponent(next)}`;
}
