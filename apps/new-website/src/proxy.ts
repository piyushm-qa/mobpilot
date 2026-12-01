import { NextResponse, type NextRequest } from "next/server";
import { clientIpFrom } from "@/lib/server/client-ip";
import { serverEnv } from "@/lib/server/env";
import { refreshSession } from "@/lib/server/refresh";
import { sessionCookieNames, writeSessionCookies } from "@/lib/server/session";

/**
 * Proxy: optimistic redirects, plus keeping the session's access token fresh before a render.
 *
 * It is never the auth boundary (auth-and-security.md:20-37). Every page, action and Route Handler
 * checks the session again through the API.
 *
 * **Refresh happens here because Server Components cannot set cookies.** When the access cookie
 * has expired but the refresh cookie is present, this calls the API once (once per 15 minutes per
 * session) and sets the new cookies on the response. `cookies()` in the same request already sees
 * them. This is a deliberate exception to "no network call in the proxy" (routing-and-layouts.md:141-144),
 * recorded in the README. Races are handled by the shared refresh result cache (lib/server/refresh.ts).
 *
 * Rules:
 * - The proxy never deletes cookies. Only /api/session/end does, after the API confirms the
 *   session is over.
 * - Redirects apply to GET and HEAD only. Server Actions POST to the page's path; those only get
 *   the refresh, and the action checks the session itself.
 */
const PROTECTED = ["/account"];
const PUBLIC_ONLY = ["/signin", "/signup"];

const matches = (pathname: string, prefixes: string[]) => prefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`));

export async function proxy(request: NextRequest) {
  const { pathname, search, searchParams } = request.nextUrl;
  const names = sessionCookieNames();
  const refreshToken = request.cookies.get(names.refresh)?.value;
  const accessToken = request.cookies.get(names.access)?.value;
  const navigating = request.method === "GET" || request.method === "HEAD";

  if (matches(pathname, PUBLIC_ONLY)) {
    // Signed-in visitors skip the sign-in and sign-up forms, except right after a session ended.
    if (navigating && refreshToken && searchParams.get("reason") !== "ended") {
      return NextResponse.redirect(new URL("/account", request.url));
    }
    return NextResponse.next();
  }

  if (!refreshToken) {
    if (navigating && matches(pathname, PROTECTED)) {
      const signIn = new URL("/signin", request.url);
      signIn.searchParams.set("next", `${pathname}${search}`);
      return NextResponse.redirect(signIn);
    }
    return NextResponse.next();
  }

  if (accessToken) return NextResponse.next();

  const outcome = await refreshSession(refreshToken, {
    ip: clientIpFrom(request.headers.get("x-forwarded-for"), serverEnv().WEBSITE_TRUST_PROXY_HOPS),
    userAgent: request.headers.get("user-agent"),
  });
  const response = NextResponse.next();
  // "ended" and "unavailable" pass through untouched: the page finds no access token and asks
  // /api/session/end, which confirms with the API before signing anyone out.
  if (outcome.kind === "ok") writeSessionCookies(response.cookies, outcome.tokens);
  return response;
}

export const config = {
  matcher: ["/account/:path*", "/signin", "/signup", "/api/organizations/:path*", "/api/session/:path*"],
};
