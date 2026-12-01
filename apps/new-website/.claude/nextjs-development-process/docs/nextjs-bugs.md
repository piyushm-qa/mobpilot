# Next.js bug catalogue

The recurring failure modes of App Router code, written so a QA engineer can recognize the
symptom and a developer can find the cause. Check here before deriving a fix from scratch —
most Next.js bugs are one of a few dozen shapes.

Every entry: **Symptom** (what a person sees) / **Cause** / **Fix** / **Owner** (the doc that
holds the rule). These are generic failure modes of the framework, not incidents from a named
repo. For React-level bugs that are not Next-specific (truncation, form copy, state races),
see the React frontend folder's `frontend-bugs.md`.

---

## Hydration

**H1 — "Text content does not match server-rendered HTML"**
- Symptom: console hydration error; content flickers or a component resets after load.
- Cause: render output differs between server and client — `Date.now()`, `new Date()` formatted
  in local time, `Math.random()`, `toLocaleString()` without a fixed locale/timezone,
  `typeof window !== 'undefined'` branches in render.
- Fix: compute on the server and pass as a prop; fix locale and `timeZone`; for genuinely
  client-only values render a placeholder and set the real value in `useEffect`, or use
  `suppressHydrationWarning` only on the single text node (e.g. a timestamp).
- Owner: `server-client-boundary.md`

**H2 — Hydration error from invalid HTML nesting**
- Symptom: hydration error naming `<div>` inside `<p>`, `<a>` inside `<a>`, `<button>` inside `<button>`.
- Cause: the browser repairs invalid markup before React hydrates, so the DOM differs.
- Fix: correct the nesting; check component composition (a `Card` rendering `<p>` wrapping a child that renders `<div>`).
- Owner: `ui-and-styling.md`

**H3 — Theme flash or hydration warning on `<html>`**
- Symptom: page loads light then switches to dark; warning about `class` on `<html>`.
- Cause: theme read from `localStorage` after hydration.
- Fix: `next-themes` with its blocking script and `suppressHydrationWarning` on `<html>` only.
- Owner: `ui-and-styling.md`

**H4 — Browser extension attributes cause hydration errors**
- Symptom: hydration errors only for some users / some browsers.
- Cause: extensions inject attributes into `<body>`/`<html>` before hydration.
- Fix: reproduce in a clean profile before "fixing" app code; not an app bug.
- Owner: `testing.md`

---

## Server/client boundary

**B1 — `'use client'` at the top of a layout or page**
- Symptom: large JS per route, slow INP on low-end devices, no obvious error.
- Cause: the directive turns the whole subtree into client code; every child ships to the browser.
- Fix: move `'use client'` to the smallest interactive leaf; pass Server Components in as `children`.
- Owner: `server-client-boundary.md`, `performance.md`

**B2 — "Functions cannot be passed directly to Client Components"**
- Symptom: build/runtime error when passing a callback or class instance as a prop.
- Cause: props crossing the boundary must be serializable.
- Fix: pass data, not functions; pass a Server Action (`'use server'`) if the client must trigger server work; convert `Date`/class instances to plain values.
- Owner: `server-client-boundary.md`

**B3 — Secret or server module in the client bundle**
- Symptom: build error "You're importing a component that needs server-only", or — worse — no error and the value appears in `.next/static`.
- Cause: a Client Component imported a module that reads secrets; the module lacked `import 'server-only'`.
- Fix: add `server-only` to every secret-reading module; move the call behind a Server Action.
- Owner: `auth-and-security.md`

**B4 — Context provider makes the app client-rendered**
- Symptom: everything under the root layout is a Client Component.
- Cause: the provider was written inline in `layout.tsx` with `'use client'` on the layout.
- Fix: a separate `providers.tsx` Client Component that takes `children`; the layout stays a Server Component.
- Owner: `server-client-boundary.md`

**B5 — Whole user record visible in the page source / RSC payload**
- Symptom: devtools shows email, hashes, internal flags in the RSC payload.
- Cause: a full DAL record passed as a prop to a Client Component.
- Fix: select only rendered fields in the DAL; optionally taint APIs as a backstop.
- Owner: `auth-and-security.md`

---

## Caching and revalidation

**C1 — User A sees user B's data**
- Symptom: personalized content (name, cart, permissions) shown to the wrong user.
- Cause: a function reading user-specific data was cached in a shared scope — `'use cache'`
  with the user id read inside instead of passed in, or a shared remote/CDN cache over
  personalized HTML.
- Fix: personalized data uses `'use cache: private'` or no cache. A plain `'use cache'` keyed
  by user id is allowed only under the four rules in `rendering-and-caching.md` ("Session-derived
  data in a shared scope"). Never CDN-cache personalized HTML.
- Owner: `rendering-and-caching.md`
- Severity: security incident — treat as P0.

**C2 — Saved change not visible after submit**
- Symptom: form succeeds, list/detail still shows the old value until manual reload.
- Cause: the Server Action did not invalidate (`updateTag`, `revalidatePath`) or used
  `revalidateTag(tag, 'max')` where read-your-own-writes was needed.
- Fix: `updateTag` for read-your-own-writes in the action; tags must match the ones set by `cacheTag`.
- Owner: `rendering-and-caching.md`, `data-fetching-and-mutations.md`

**C3 — Change visible on one server, not another**
- Symptom: data "flips" between old and new on refresh in production; never in dev.
- Cause: self-hosted multi-instance deploy with per-instance cache; invalidation hit one pod.
- Fix: shared `cacheHandler` / `cacheHandlers` with tag coordination.
- Owner: `deployment-and-config.md`

**C4 — Build error: uncached data accessed outside `<Suspense>`**
- Symptom: `next build` fails under `cacheComponents: true` pointing at a component reading cookies/headers/searchParams or uncached fetch.
- Cause: runtime data in the static shell with no Suspense boundary.
- Fix: wrap that component in `<Suspense>` with a layout-matching fallback, or cache the data (`'use cache'`) if it is not per-request.
- Owner: `rendering-and-caching.md`

**C5 — `cookies()` inside `'use cache'` errors**
- Symptom: error about accessing request data inside a cache scope.
- Cause: runtime APIs are not allowed inside a plain `'use cache'` function.
- Fix: read the cookie outside and pass the value as an argument, or use `'use cache: private'`.
- Owner: `rendering-and-caching.md`

**C6 — `revalidateTag('x')` type error after upgrading**
- Symptom: TS error on single-argument call in v16.
- Cause: second `profile` argument is required in v16.
- Fix: `revalidateTag('x', 'max')` for SWR, or `updateTag('x')` inside a Server Action for immediate expiry.
- Owner: `rendering-and-caching.md`

**C7 — Data fresh in dev, stale in production (v14 repos)**
- Symptom: fetched data never updates in production.
- Cause: v14 cached `fetch` by default; v15+ does not. Code written against one default runs on the other.
- Fix: detect the version (`variants.md`) and state cache intent explicitly on every fetch / with `'use cache'`.
- Owner: `rendering-and-caching.md`

---

## Data fetching and mutations

**D1 — Slow page that is fast on each individual call**
- Symptom: TTFB is the sum of several backend calls.
- Cause: sequential `await`s for independent data (waterfall), often across parent/child components.
- Fix: start independent calls together (`Promise.all`, or start promises then await); push slow independent data into its own Suspense boundary.
- Owner: `data-fetching-and-mutations.md`, `performance.md`

**D2 — `redirect()` "doesn't work" inside a Server Action**
- Symptom: action completes, no navigation; or an error toast shows "NEXT_REDIRECT".
- Cause: `redirect()` throws a control-flow error; a surrounding `try/catch` swallowed it.
- Fix: call `redirect()` after the `try/catch`, or call `unstable_rethrow(err)` first thing in the `catch` (from `next/navigation`).
- Owner: `data-fetching-and-mutations.md`

**D3 — Client `useEffect` fetch duplicating server work**
- Symptom: content pops in after load (CLS, slow LCP); double requests to the backend.
- Cause: data fetched on the client that the Server Component could have fetched.
- Fix: fetch in the Server Component and pass down; client fetching only for polling, infinite scroll, or user-triggered refetch.
- Owner: `data-fetching-and-mutations.md`

**D4 — Same backend call made twice per request**
- Symptom: backend logs show duplicate calls from one page load.
- Cause: `generateMetadata` and the page (or two components) call a non-memoized DAL function.
- Fix: wrap the DAL function in `React.cache`.
- Owner: `data-fetching-and-mutations.md`, `seo-and-metadata.md`

**D5 — Backend 401s from the BFF**
- Symptom: server-rendered pages fail auth even though the browser is signed in.
- Cause: the DAL did not forward the session cookie / header to the Express API.
- Fix: forward the credential explicitly in the DAL's request helper.
- Owner: `auth-and-security.md`

---

## Routing and navigation

**R1 — Auth check bypassed on client navigation**
- Symptom: a revoked/expired user keeps navigating between pages in the app section.
- Cause: the only session check lives in a layout, which does not re-render on navigation between its children.
- Fix: verify in the DAL / page; layout check is optimistic only.
- Owner: `auth-and-security.md`, `routing-and-layouts.md`

**R2 — Build error: missing `default.tsx` for a parallel route slot**
- Symptom: `next build` fails (v16), or a slot 404s on hard refresh.
- Fix: add `default.tsx` to every `@slot`.
- Owner: `routing-and-layouts.md`

**R3 — `params` / `searchParams` / `cookies()` used synchronously**
- Symptom: v15 warnings; v16 runtime errors or `undefined`.
- Fix: `await` them (run the async request-API codemod across the repo).
- Owner: `routing-and-layouts.md`

**R4 — `middleware.ts` silently not running after upgrade**
- Symptom: redirects/headers set in middleware stop applying.
- Cause: v16 renamed middleware to `proxy.ts` with an exported `proxy` function.
- Fix: run the codemod; confirm the `matcher`.
- Owner: `routing-and-layouts.md`

**R5 — Soft 404**
- Symptom: missing records return 200 with "not found" text; search engines index them.
- Fix: call `notFound()` before content streams.
- Owner: `seo-and-metadata.md`

---

## Performance

**P1 — LCP image loads late**
- Cause: hero image not preloaded (`preload` / `fetchPriority="high"` on v16; `priority` on ≤ v15, deprecated in v16), lazy-loaded above the fold, inside a late Suspense boundary, or rendered by a Client Component after hydration.
- Fix: per `performance.md`'s LCP playbook (next/image with `preload`, in the server-rendered static shell, correct `sizes`).

**P2 — Layout shift on load**
- Cause: images without dimensions, web fonts without `next/font`, Suspense fallbacks that do not match final layout, late-injected banners.
- Fix: `performance.md` CLS playbook; skeletons sized like the content (`ui-and-styling.md`).

**P3 — Route JS jumped after adding one import**
- Cause: barrel-file import of a large library, a heavy client-only library imported in a shared Client Component, an icon set imported as a whole.
- Fix: direct imports / `optimizePackageImports`, `next/dynamic` for heavy below-the-fold widgets; confirm with `next experimental-analyze`.
- Owner: `performance.md`

**P4 — Entire route became dynamic**
- Symptom: a page that was static/prerendered now renders per request; TTFB rises.
- Cause: one `cookies()`/`headers()`/`searchParams` read high in the tree (often a layout or header component).
- Fix: move the read into the smallest component and wrap it in Suspense.
- Owner: `rendering-and-caching.md`

**P5 — Slow interactions (INP) on list pages**
- Cause: large client-rendered lists, expensive re-renders on each keystroke, synchronous work in event handlers.
- Fix: `performance.md` INP playbook (keep lists server-rendered, `useTransition`/`useDeferredValue`, virtualize long lists).

---

## Security

**S1 — Server Action callable by an unauthorized user** — no authz inside the action. Owner: `auth-and-security.md`.
**S2 — Open redirect via `?next=`** — unvalidated redirect target. Owner: `auth-and-security.md`.
**S3 — Auth only in `proxy.ts`** — bypassable (CVE-2025-29927 class). Owner: `auth-and-security.md`.
**S4 — Outdated `next`/`react` with a known advisory** (e.g. CVE-2025-55182). Owner: `auth-and-security.md`.
**S5 — Stored XSS through JSON-LD or CMS HTML** — unescaped `dangerouslySetInnerHTML`. Owner: `auth-and-security.md`, `seo-and-metadata.md`.

---

## UI

**U1 — Horizontal scroll on phones** — fixed widths, unwrapped tables, long unbroken strings. Owner: `ui-and-styling.md`.
**U2 — Focus lost or trapped after a dialog closes / route changes** — non-Radix custom dialog, missing focus return. Owner: `ui-and-styling.md`.
**U3 — Loading state flashes for fast responses** — Suspense fallback with no layout match or a spinner in place of a skeleton. Owner: `ui-and-styling.md`.
**U4 — Truncated values on a no-truncation product** — the React frontend folder's `variants.md` truncation-policy axis applies unchanged.

---

## Checklist (when filing or fixing)

- [ ] Matched the symptom to an entry here before deriving a fix.
- [ ] Reproduced on a production build (`next build && next start`), not only `next dev`.
- [ ] Fixed the cause named in the entry, not the symptom.
- [ ] Verified at the breakpoint, theme, user and instance count the bug was reported under.
- [ ] Added a test at the lowest layer that catches it (`testing.md`).
- [ ] Proposed a new entry here if the bug was a shape not yet listed.
