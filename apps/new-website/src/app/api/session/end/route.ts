import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { forwardedClient } from "@/lib/server/api-client";
import { refreshSession } from "@/lib/server/refresh";
import { safeNext } from "@/lib/server/safe-next";
import { clearSessionCookies, markSessionEndAttempt, readSessionCookies, writeSessionCookies } from "@/lib/server/session";

/**
 * GET /api/session/end?next=/account
 *
 * A page lands here when the API rejected its access token. Before signing anyone out, this asks
 * the API whether the session is really over by refreshing with the current refresh token.
 * - Refreshed: set the new cookies and go back to `next`, once. A 30-second marker stops a loop.
 * - Ended (401): delete the session cookies and go to sign-in.
 * - API unreachable: say so and offer a retry. Never sign out on a network error
 *   (client-contract.md:86-88).
 *
 * A link from another site cannot sign anyone out: cookies are deleted only after the API
 * confirms the session is over.
 */
export async function GET(request: NextRequest) {
  const next = safeNext(request.nextUrl.searchParams.get("next"));
  const signIn = new URL("/signin", request.url);
  signIn.searchParams.set("reason", "ended");
  signIn.searchParams.set("next", next);

  const { refreshToken, endAttempted } = await readSessionCookies();
  const jar = await cookies();

  if (!refreshToken || endAttempted) {
    clearSessionCookies(jar);
    return NextResponse.redirect(signIn, 303);
  }

  const outcome = await refreshSession(refreshToken, await forwardedClient());
  if (outcome.kind === "ok") {
    writeSessionCookies(jar, outcome.tokens);
    markSessionEndAttempt(jar);
    return NextResponse.redirect(new URL(next, request.url), 303);
  }
  if (outcome.kind === "ended") {
    clearSessionCookies(jar);
    return NextResponse.redirect(signIn, 303);
  }

  const retry = `/api/session/end?next=${encodeURIComponent(next)}`;
  const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>MobPilot is unreachable</title></head><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.5rem;line-height:1.5;color:#1a1a18"><h1 style="font-size:1.5rem">We couldn't reach MobPilot</h1><p>You are still signed in. Check your connection, then try again.</p><p><a href="${retry}">Try again</a></p></body></html>`;
  return new NextResponse(page, {
    status: 503,
    headers: { "Content-Type": "text/html; charset=utf-8", "Retry-After": "5", "Cache-Control": "no-store" },
  });
}
