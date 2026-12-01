# MobPilot website

The public site and the account pages, built with Next.js 16 (App Router), React 19, Ant Design 6,
Tailwind CSS 4 and TypeScript. It replaces the static `apps/website`.

| Route | What | Rendered |
|---|---|---|
| `/` | Landing page | Static (prerendered at build). No Ant Design |
| `/signup`, `/signin`, `/verify-email`, `/forgot-password`, `/reset-password` | Account forms | Static shell + client form islands posting to Server Actions |
| `/account` | Profile, organizations, create organization with live set-up status | Static chrome + per-request content streamed from the server |
| `/api/organizations/[uuid]` | Set-up status for the account page's poll | Route Handler |
| `/api/session/end` | Ends a session the API no longer accepts | Route Handler |
| `/api/health` | This server is up (does not call the API) | Route Handler |

The team rules this follows are in `.claude/nextjs-development-process` (and the shared React
lessons in `.claude/frontend-development-process`).

## Run it

Needs Node 22 (`.nvmrc`), the API (`apps/new_api`) with its tenant worker, and Mailpit
(`docker compose up -d` at the repo root).

```bash
cp .env.example .env.local     # then check BACKEND_URL
npm ci
npm run dev                    # http://localhost:3000 (generates the antd CSS first)
```

Production build:

```bash
npm run build && npm start
```

Checks:

```bash
npm run typecheck && npm run lint && npm test   # unit and component tests (Vitest, MSW)
npm run test:e2e                                # end to end (Playwright, installed Chrome) against
                                                # `npm start` + the API + its worker + Mailpit
```

The end-to-end suite creates its own accounts. The API's per-IP auth limit (20 per 15 minutes) is
too low for a full run from one machine: raise `AUTH_RATE_LIMIT_MAX` in the API's local `.env`.

## How it talks to the API

**The browser never calls the API.** Every call is made by this site's server (a BFF), and the CSP
(`connect-src 'self'`) enforces that in the browser.

- **Reads:** Server Components call a server-only data layer (`src/features/*/server/queries.ts`).
- **Writes:** forms post to Server Actions (`src/features/*/server/actions.ts`). Each action
  validates with the same zod schema the form uses, and the API checks everything again.
- **Two Route Handlers wrap API calls for the browser:** the set-up poll, and session end.
- **One transport:** `src/lib/server/backend.ts` owns the base URL, the timeout, the forwarded
  client identity, and the mapping of the API's envelope to data or an `ApiError`.

### The layout fetches, the page uses it

A Next.js layout cannot pass props to its page. The account layout's user menu and the account page
both call `getCurrentUser()`, a `React.cache` loader, so the API is asked once per request.
Neither result is stored beyond the request: all account data is per user and never enters a
shared cache.

### Session

The site signs in to the API as the `web_bff` client and holds the API session for the browser in
httpOnly cookies:

| Cookie | Holds | Lifetime |
|---|---|---|
| `mp_at` | The API's access token | 14 min (one minute less than the token) |
| `mp_rt` | The refresh token, rotated on every refresh | 30 days, sliding |
| `mp_se` | A marker that stops a failing session from looping | 30 s |

All are `HttpOnly`, `SameSite=Lax` and `Path=/`. With `COOKIE_SECURE=true` they are also `Secure`
and named with the `__Host-` prefix.

- **Refresh.** `src/proxy.ts` refreshes when `mp_at` has expired and `mp_rt` is present, before
  the page renders. Server Components cannot set cookies; the proxy can, and the render sees the
  new cookie. This is a deliberate exception to "no network call in the proxy": it happens once
  per 15 minutes per session.
- **Races.** Two tabs, parallel requests, or a navigation aborted mid-refresh can each present the
  same old refresh token. `src/lib/server/refresh.ts` keeps each refresh *result* for 60 s, keyed
  by a hash of the old token, so the API sees every token once and never mistakes a race for
  token theft. The cache lives in this process: **run one instance, or move this cache to a
  shared store (Redis) before scaling out.**
- **Ending a session.** The proxy never deletes cookies. When the API rejects a page's access token
  (for example after "sign out of all devices" elsewhere), the page goes to `/api/session/end`.
  It refreshes once to confirm with the API:
  - still valid: it keeps the session and returns to the page;
  - over: it clears the cookies and goes to sign-in;
  - API unreachable: it offers a retry and never signs out.
- **Sign out** always clears the cookies, even when the API cannot be reached within 2 s. Other
  open tabs follow through a `BroadcastChannel`.
- **Rate limits are per visitor.** The site forwards the visitor's IP as a single
  `X-Forwarded-For` value. That value is taken by position from the incoming chain using
  `WEBSITE_TRUST_PROXY_HOPS`, which must be at least 1 behind a load balancer. The API must trust
  this server by address (`TRUSTED_PROXIES` in apps/new_api).

## Styles

- **Cascade layers.** The order is `theme, base, antd, components, utilities`, declared first in
  `src/styles/globals.css` and repeated inline in `<head>`. Tailwind's preflight cannot break Ant
  Design, and our CSS Modules (`components`) and Tailwind utilities override antd without
  `!important`.
- **Ant Design runs with zero runtime.** `scripts/extract-antd-css.mts` renders the components we
  use with the theme (`src/theme/antd-theme.ts`) and writes `src/styles/antd.generated.css`
  (git-ignored, regenerated by `predev` / `prebuild`). **After using a new antd component, add it
  to `COMPONENTS` in that script.** Runtime CSS-in-JS is avoided because it reads the clock while
  rendering, which Cache Components refuses in prerendered pages, and because the rules forbid it.
- **Tokens.** Colours live in `src/theme/tokens.ts` (for antd, which needs literal values) and in
  the Tailwind `@theme` block. A test keeps them in sync.
- **Tailwind through PostCSS** (`postcss.config.mjs`). Do not switch to the
  `@tailwindcss/turbopack` loader rule: its `*.css` match also turns CSS Modules into global CSS.
- **No antd `App`, `message`, `notification` or `Modal` yet.** Their portal code reads the clock
  on import. Load them on the client after a user action if they become necessary.

## Configuration

`.env.example` lists every variable. `src/lib/server/env.ts` validates them at start-up. Rules:
- An `APP_ORIGIN` other than localhost requires `COOKIE_SECURE=true` and
  `WEBSITE_TRUST_PROXY_HOPS ≥ 1`.
- HSTS and `upgrade-insecure-requests` are sent only when `APP_ORIGIN` is https.

## Security decisions

- **One static Content-Security-Policy** (`next.config.ts`). A nonce CSP would force every page to
  render per request, and Next.js documents it as incompatible with Partial Prerendering. So
  scripts and styles allow `'unsafe-inline'`. `connect-src 'self'`, `frame-ancestors 'none'`,
  `form-action 'self'`, `base-uri 'none'` and `object-src 'none'` still apply. Next.js's
  experimental SRI is a possible later hardening.
- **Email-link tokens stay out of the address bar.** They arrive in the URL fragment and are
  removed from it on load. Verifying needs a button press, because mail scanners open links.
  Token pages send no `Referer`.
- **`?next=` after sign-in** accepts only paths inside `/account`.
- **Old `.html` links** from emails already sent redirect permanently, with their fragment intact.
