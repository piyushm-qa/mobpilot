# Auth and security

Applied to **every** change, while writing — not as a review afterwards. Phase 7 of
`development-process.md` requires you to state the outcome; silence is not an outcome.

A Next.js app is not a frontend in the sense the React frontend folder means it. It runs code
on a server, holds secrets, receives requests at endpoints it generated for you, and decides
what HTML a user gets. Every rule in the React frontend folder's `security.md` still applies
to whatever ships to the browser; this file adds the rules for the half that runs on the
server, which is where most Next.js-specific security failures live.

The token lifecycle itself — rotation families, reuse detection, the revocation matrix — is
owned by the backend folder's `security.md` and `sessions-and-tokens.md`. This file only
states where the Next.js half of that system may hold and forward credentials.

---

## Where authentication is checked

**Verify the session at the data, not at the door.** The authoritative check lives in the
data access layer (DAL) — the server-only module every Server Component, Server Action and
Route Handler goes through to read or write data (shape: `data-fetching-and-mutations.md`).
A check in `proxy.ts` or in a layout is an optimistic convenience for redirects, never the
boundary.

Three reasons, each sufficient on its own:

- **`proxy.ts` is not an auth boundary.** It sees the request before routing, can be
  misconfigured by a `matcher` that misses a path, and has been bypassed outright:
  CVE-2025-29927 let a forged `x-middleware-subrequest` header skip middleware entirely
  (fixed in 15.2.3 / 14.2.25). Any app whose only auth check lived in middleware was open.
- **A layout does not re-render on client navigation between its child pages.** A session
  check in `app/(app)/layout.tsx` runs once; a user whose session is revoked keeps navigating
  inside that layout with no new check (`routing-and-layouts.md` explains partial rendering).
- **Server Actions and Route Handlers are reachable without the page.** They are HTTP
  endpoints. Anyone can POST to them directly, so a check that lives only in the page that
  renders the form protects nothing.

```ts
// lib/server/session.ts — illustrative shape
import 'server-only';
import { cache } from 'react';
import { cookies } from 'next/headers';

export const getSession = cache(async () => {
  const token = (await cookies()).get('session')?.value;
  if (!token) return null;
  return verifyWithBackend(token); // or verify the JWT locally — see below
});

export async function requireUser() {
  const session = await getSession();
  if (!session) throw new UnauthorizedError();
  return session.user;
}
```

`React.cache` dedupes the check within one request, so calling `requireUser()` in the page, in
three components and in the DAL costs one verification, not five. There is no performance
argument for skipping it.

> **Trap:** using `proxy.ts` for auth because "it runs on every request." It runs on every
> request the `matcher` matches, before routing, with no access to what the route will read.
> Use it for the cheap optimistic redirect (no cookie → `/sign-in`) and nothing more.

---

## Every Server Action authenticates and authorizes itself

**A `'use server'` function is a public POST endpoint with an unguessable-looking ID.** The ID
is not a secret: it ships in the client bundle of any page that imports the action. Treat each
exported action exactly like an Express route handler:

1. **Authenticate** — `requireUser()` first line.
2. **Validate** — parse the input with zod. The TypeScript signature is not validation; the
   client can send anything.
3. **Authorize** — does *this* user own *this* record? Check ownership against the database or
   the backend, never against an id the client sent alongside the request.
4. **Return a minimal result** — never the full record when the UI needs a status.

```ts
'use server';
export async function archiveProject(_prev: State, formData: FormData) {
  const user = await requireUser();
  const { projectId } = ArchiveSchema.parse(Object.fromEntries(formData));
  await projects.archive({ projectId, actorId: user.id }); // DAL re-checks ownership
  updateTag(`project:${projectId}`);
  return { ok: true };
}
```

> **The failure this prevents:** an action rendered only behind an admin-only page, with no
> role check of its own. A non-admin who reads the action ID from any bundle that imports it
> — or from a page they *can* reach that imports the same module — calls it directly.

**Export only what is meant to be called.** Every exported function in a `'use server'` file
becomes an endpoint. Internal helpers go in a separate `server-only` module.

---

## Credentials: where they may live

| Credential | Lives | Never |
| --- | --- | --- |
| Refresh token | `httpOnly`, `secure`, `sameSite=lax` (or `strict`) cookie set by the Express backend or by a Next Route Handler acting for it | in JS-readable storage, in a Server Component prop, in a URL |
| Access token / session cookie | `httpOnly` cookie; read on the server with `cookies()` | `localStorage`, `sessionStorage`, a client store, a `NEXT_PUBLIC_*` var |
| Backend API key / service secret | server env var, read only in `server-only` modules | any `NEXT_PUBLIC_*` var, any Client Component file |

The React frontend folder's `security.md` explains why script-readable storage is wrong for
either token; nothing about Next changes that. What Next changes: **the server half can hold
the session**, so the browser does not need to read a token at all. Prefer that shape — the
BFF reads the cookie, calls the Express API server-to-server with it, and returns rendered
HTML or a minimal result.

**Forward the user's credential explicitly, and only to the backend.** When a Server Component
or Server Action calls the in-house Express API, forward the session cookie or translate it to
an `Authorization` header in the DAL. Never forward the whole incoming `headers()` object — it
carries cookies for every other service on the domain and can carry a spoofed
`X-Forwarded-For` the backend trusts.

**Refresh is the backend's job; single-flight still applies.** If the BFF refreshes on the
user's behalf (a 401 from Express → refresh → retry), do it once per request, set the new
cookie on the response, and never from a Server Component render (they cannot set cookies —
only Server Actions, Route Handlers and `proxy.ts` can).

---

## Server-only code and the client bundle

**Every module that reads a secret, the database, or the backend with credentials starts with
`import 'server-only'`.** The import turns an accidental client import into a build error
instead of a shipped secret. The boundary rules themselves are owned by
`server-client-boundary.md`; this is the security consequence.

**`NEXT_PUBLIC_` means public.** Next inlines those values into the client bundle at build
time. A key that needs `NEXT_PUBLIC_` to "work" in a Client Component is a key the design wants
on the server — move the call to a Server Action or Route Handler instead.

> **Trap:** renaming `API_SECRET` to `NEXT_PUBLIC_API_SECRET` because a Client Component read
> `undefined`. The `undefined` was the protection working. Grep the built `.next/static` output
> for the value if you ever need to prove a secret did not ship.

**Shape data before it crosses to the client.** A Server Component passing a whole user record
as a prop to a Client Component serializes every field into the page's RSC payload, readable in
devtools. Select the fields the component renders. Optionally add the React taint APIs as a
backstop (`experimental.taint: true`, then `experimental_taintObjectReference` /
`experimental_taintUniqueValue` in the DAL) — they are experimental and do not replace shaping.

---

## Request and response hardening

**Security headers** — set in `next.config` `headers()` (static) or in `proxy.ts`:
`Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Referrer-Policy:
strict-origin-when-cross-origin`, `Permissions-Policy`, and `frame-ancestors` via CSP (or
`X-Frame-Options: DENY`).

**CSP with nonces costs static rendering.** The documented pattern generates a nonce per
request in `proxy.ts`, sets it on `Content-Security-Policy` and an `x-nonce` request header, and
Next attaches it to its own scripts. The price: **every page must render dynamically** — static
optimization, ISR and Partial Prerendering are all incompatible with per-request nonces. On a
content site that is a direct LCP/TTFB regression (`performance.md`). Decide per product:

| Product shape | CSP approach |
| --- | --- |
| Authenticated app, already dynamic | nonce-based CSP in `proxy.ts` |
| Public/marketing, statically rendered | static CSP in `next.config` headers with hashes/allow-lists, no nonce |

**`dangerouslySetInnerHTML` only with sanitized input.** CMS rich text and markdown are run
through a sanitizer (DOMPurify / `isomorphic-dompurify`, or a markdown renderer that escapes
HTML) on the server before render. JSON-LD is the one routine exception, and it must escape
`<` (`seo-and-metadata.md` shows the shape).

**Redirects take allow-listed destinations.** A `?next=` or `?returnTo=` parameter passed
straight to `redirect()` is an open redirect. Accept relative paths only (starts with `/`, not
`//`), or match against a list.

**`images.remotePatterns` is an allow-list, not a convenience.** The image optimizer fetches
whatever URL matches. A wildcard hostname turns your server into a proxy for arbitrary
fetches and a bandwidth bill. List exact hosts and path prefixes.

**Route Handlers follow the backend's rules.** A `route.ts` that mutates state checks auth,
validates input, and — when called cross-origin or by a form — needs CSRF protection. Server
Actions get origin checking from Next (the `Origin` must match the `Host`, extendable through
`experimental.serverActions.allowedOrigins` when a reverse proxy sits in front); Route Handlers
get nothing automatically. Do not add a
permissive CORS header to a Route Handler that reads the session cookie.

**Rate limiting and abuse controls stay on the backend.** Sign-in, OTP and password reset
limits are the backend folder's concern (`api-limits-and-errors.md`); the BFF must forward the
real client IP the way the backend expects, not erase it.

---

## Framework patching is a security task

**Keep `next`, `react` and `react-dom` on patched versions.** CVE-2025-55182 (December 2025) was
a critical remote-code-execution flaw in the React Server Components protocol, affecting
Next 15.x and 16.x until patched — reachable on any App Router app, auth or not. A Phase 7
review for any change that touches `package.json`, and a periodic check otherwise:

```bash
npm ls next react react-dom        # versions actually resolved
npm audit --omit=dev               # or pnpm audit / yarn npm audit
```

Check the Next.js security advisories page for the version line in use. "We're on a minor
behind" is a finding to raise, not a style preference.

---

## Auth UX boundaries

Sign-in, sign-up, OTP and reset screens follow the React frontend folder's `auth-and-flows.md`
and `design-patterns.md` (the split-hero shell, guard triad, boot-time splash). In App Router
terms:

- **Route guard** = the DAL check plus a `redirect('/sign-in')` from the Server Component, with
  the optimistic `proxy.ts` redirect in front. No client-side guard that renders the protected
  page then bounces.
- **Public-only routes** (sign-in) redirect a signed-in visitor away on the server.
- **Sign-out** is a Server Action that calls the backend logout (it must reach the server even
  with an expired access token — backend folder's `sessions-and-tokens.md`), deletes the
  cookies, and redirects. Clearing client state alone is not a sign-out.

---

## Closing checklist

- [ ] Authorization is verified in the DAL / at the data, not only in `proxy.ts` or a layout.
- [ ] Every new or changed Server Action authenticates, validates with zod, and authorizes
      record ownership itself; every exported function in the file is meant to be public.
- [ ] Every Route Handler that mutates checks auth, validates input, and has no permissive CORS.
- [ ] Tokens live in `httpOnly` cookies; nothing credential-shaped is in `localStorage`, a
      client store, a `NEXT_PUBLIC_*` variable, or a prop passed to a Client Component.
- [ ] Every module touching secrets, the DB or credentialed backend calls imports `server-only`.
- [ ] Data passed to Client Components is shaped to the fields rendered — no whole records.
- [ ] The DAL forwards only the session credential to the backend, not the full incoming headers.
- [ ] Redirect targets from user input are relative-only or allow-listed.
- [ ] `images.remotePatterns` lists exact hosts — no wildcard hostnames.
- [ ] CSP approach matches the route's rendering mode (nonce ⇒ dynamic, stated and accepted).
- [ ] `dangerouslySetInnerHTML` input is sanitized on the server.
- [ ] `next`, `react`, `react-dom` are on patched versions; audit run if dependencies changed.
- [ ] Security review outcome stated in the report, even when it is "no new surface."
