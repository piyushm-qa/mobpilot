---
name: nextjs-developer
description: Add or change a route, a Server Component, a client island, a Server Action, a Route Handler, a data-access function, or caching/revalidation wiring in the team's Next.js App Router repos. Use when the repo has `next` in package.json and an `app/` directory, for any non-trivial change — this is the entry point that decides where code runs and how fresh its data must be. Do NOT use for a non-Next React app (CRA, Vite, Gatsby, browser extension) — that is the React frontend folder's `react-frontend-developer` skill. Do NOT use to extend a Pages-Router-only repo beyond maintenance fixes — new routes belong in `app/`, and migrating is an R&D decision. Do NOT use for pure Express/API work — that is the backend folder's `nodejs-backend-developer` skill.
---

# Next.js developer

Most Next.js defects an AI session ships come from two decisions made by accident rather
than on purpose: **where a piece of code runs** (server or browser) and **how fresh its data
must be** (static, tagged, per-user, per-request). Get those two right, deliberately, before
writing a line, and the rest is matching the sibling file.

## Do this first

0. **Read `development-process.md`** — the mandatory workflow. Phase 2 (scope) requires the
   rendering decision below to be written down; Phase 6 (verify) requires measuring, not
   compiling.
1. **Open the repo.** `package.json`, `next.config.*`, `app/`, and a sibling route segment of
   whatever you are about to write — the whole segment folder, not just `page.tsx`.
2. **Read `variants.md` and run its detection commands.** Next 14, 15 and 16 behave
   differently on caching, async params and middleware/proxy. Do not carry a version's rules
   into a repo running another.
3. **Read the bundled docs when the repo is on 16.2+** — `node_modules/next/dist/docs/`. Your
   training data is older than the installed framework; the installed docs win.

## Never assume these — detect them

| Axis | How to check |
| --- | --- |
| Next version | `grep '"next":' package.json` — v14 / v15 / v16 change caching defaults, async APIs, and `middleware.ts` → `proxy.ts` |
| Router | `ls app pages 2>/dev/null` — App Router, Pages Router, or mixed (migration in progress) |
| Cache Components | `grep -n cacheComponents next.config.*` — on means dynamic-by-default + `'use cache'`; off means the older fetch/segment-config model |
| Data source | Express API via a server-only DAL (default here), direct DB, or a CMS — `ls lib/server src/lib/server 2>/dev/null`, grep for the ORM/client |
| Auth | Cookie forwarded to the Express API, Auth.js, or another library — see `auth-and-security.md` |
| UI stack | Tailwind v4 + shadcn/ui (`components.json`), another component library, or StyleSeed |
| Client state | `grep -oE '"(zustand|@tanstack/react-query|nuqs|swr|@reduxjs/toolkit)"' package.json` |
| React Compiler | `grep -n reactCompiler next.config.*` — changes whether manual memoisation is expected |
| Deploy target | Vercel, standalone Docker (`output: 'standalone'`), or static export |

## Decision 1 — where does this code run?

Walk it top to bottom; stop at the first "yes".

| Question | Then it is | Rule |
| --- | --- | --- |
| Does it only render data, with no state, effect, event handler or browser API? | **Server Component** (default) | No directive. Async, fetches through the DAL. See `server-client-boundary.md` |
| Does it need `onClick`, `useState`, `useEffect`, a browser API, or a client-only library? | **Client island** | `'use client'` on the **smallest leaf** that needs it — never the page, never a layout. Server content passes in as `children` |
| Does the user change data (form submit, button mutation)? | **Server Action** | `'use server'`, zod-validate input, authN + authZ inside the action, then `updateTag`/`revalidateTag`. It is a public endpoint |
| Does a non-browser caller need an HTTP endpoint (webhook, third party, mobile, file stream)? | **Route Handler** (`route.ts`) | Not for your own pages' reads or mutations — those are RSC fetches and Server Actions |
| Is it a redirect, rewrite, locale or header decision before routing? | **Proxy** (`proxy.ts`, v16; `middleware.ts` on ≤15) | Never the auth boundary — authorise at the data. See `routing-and-layouts.md` |

## Decision 2 — how fresh must this data be?

| Freshness | Shape | Notes |
| --- | --- | --- |
| Same for every user, changes rarely | `'use cache'` + `cacheLife('days'\|'max')` + `cacheTag(...)` | Prerenders into the static shell |
| Same for every user, changes on a known event | `'use cache'` + `cacheTag` → `updateTag` (Server Action, read-your-writes) or `revalidateTag(tag, 'max')` | v16 requires the second `revalidateTag` argument |
| Per user, tolerable to cache briefly | `'use cache: private'` + `cacheLife` | Stored in that user's browser only, never on the server. Never pass a cookie or token into a plain `'use cache'` |
| Per request (cookies, headers, searchParams, live data) | Uncached, inside a `<Suspense>` boundary | With `cacheComponents` the build errors if it is not under Suspense |

The table is the Cache Components model (v16, `cacheComponents: true`). With it off, the same
four freshness levels map to `fetch` cache options, `export const revalidate`, and a dynamic
route — see "Model B" in `rendering-and-caching.md`. Never mix the two models in one repo.

Write both decisions into the Phase 2 scope statement: *"Server page; one client island
(filter bar); list data `'use cache'` tagged `products`; action revalidates via `updateTag`."*
When the change touches more than one read, add the **cache map** from
`rendering-and-caching.md` ("Choosing a caching strategy"). Full matrix and version
differences are there too.

## Non-negotiables

- **Server by default.** `'use client'` goes on a leaf, with a reason. A `'use client'` at the
  top of a page or layout ships that whole subtree's JS to every visitor.
- **Nothing personal inside a shared cache.** Reading a cookie, session or user id inside a
  plain `'use cache'` scope (or a v15 `force-cache` fetch) serves one user's data to another.
- **Every Server Action authenticates, authorises and validates** — on its own, every time.
  Hiding a button is not authorisation.
- **No secret crosses the boundary.** Server-only modules import `'server-only'`; only
  `NEXT_PUBLIC_*` reaches the browser and it is inlined at build time.
- **Every mutation revalidates something.** An action that writes and does not call
  `updateTag`/`revalidateTag`/`revalidatePath` leaves stale UI.
- **`redirect()` and `notFound()` are never inside a `try/catch`** that swallows them.
- **Await `params`, `searchParams`, `cookies()`, `headers()`** — async in v15, mandatory in v16.
- **No waterfalls.** Independent reads start together. No layout awaits runtime data or
  `params` at its top level. No `useEffect` fetch for data the server has
  (`waterfalls-and-rendering.md`).
- **Stay inside the performance budget** in `performance.md`. A change that adds client JS
  states the cost.
- **Never weaken an auth check to unblock a demo.** Raise the conflict.

## Procedure

1. Orient and detect (above). Open the sibling segment.
2. Scope: one sentence, the two decisions, the layers touched, what is not touched.
3. Feasibility: existing DAL function, component, or action already doing this? Reuse it.
4. Implement in dependency order: DAL function → Server Component page → Suspense/loading →
   error/not-found → client islands → Server Action + revalidation → metadata. For a whole new
   route, use `nextjs-route-generator`.
5. Verify (Phase 6): type-check, lint (ESLint/Biome directly — `next lint` is gone in v16),
   tests, `next build` (catches Suspense/boundary errors a dev server forgives; confirm each
   touched route's ○/◐/ƒ mode), then `next start` — load it in a browser on the **production
   build**, read the console for hydration warnings, check every breakpoint, check the
   mutation's revalidation actually refreshes the UI, check personalised data with a **second
   session**, and record the route's client JS before → after against `performance.md`.
6. Security review: walk `auth-and-security.md`'s checklist and state the outcome.
7. Report what was verified and what was not.

## Load alongside (from `skills-catalog.md`)

| When | Community skill |
| --- | --- |
| Any component or data-fetch change with perf impact | `react-best-practices` |
| UI work | `nextjs-ui-builder` (this folder) plus `shadcn`, `tailwind-patterns` |
| Client server-state is genuinely needed | `tanstack-query-expert` |
| Validation schemas | `zod-validation-expert` |
| Verifying in a real browser | `playwright-skill` or `browse` |

`nextjs-app-router-patterns` and `senior-frontend` contain pre-v16 APIs (single-argument
`revalidateTag`, `unstable_cache`, `middleware.ts`) — where they disagree with these documents,
these documents win.

## References

| File | When |
| --- | --- |
| `development-process.md` | First, always — the mandatory workflow |
| `variants.md` | Second — detect version, router, caching mode, data source |
| `server-client-boundary.md` | Every decision about `'use client'`, splitting a component, props across the boundary, providers |
| `rendering-and-caching.md` | Every decision about freshness, `'use cache'`, revalidation, the cache map |
| `waterfalls-and-rendering.md` | Every data read and client state change: waterfall shapes, re-render rules |
| `performance.md` | Budgets, measurement, the perf playbooks, images |
| `data-fetching-and-mutations.md` | DAL shape, Server Actions, Route Handlers, client fetching |
| `routing-and-layouts.md` | Segment files, route groups, parallel/intercepting routes, proxy |
| `project-structure.md` | Where a file goes and what it is named |
| `state-management.md` | Server → URL → local → store ladder |
| `ui-and-styling.md` | Tokens, shadcn, a11y, responsive, dark mode |
| `auth-and-security.md` | Anything touching auth, actions, secrets, headers |
| `seo-and-metadata.md` | Public routes, metadata, sitemap |
| `testing.md` | What to test where and what "verified" means |
| `deployment-and-config.md` | `next.config`, env vars, self-host vs Vercel |
| `nextjs-bugs.md` | Check before re-deriving a fix |
| `mcp-servers.md` | `next-devtools-mcp` and browser verification |
| `skills-catalog.md` | Which community skill to load, and which are stale |
