# Rendering and caching

How a route renders and what gets cached decide most of its speed and most of its
correctness risk. A route that could be static but renders per request wastes TTFB on
every visit. A route that caches what it shouldn't shows one user's data to another, or
shows stale data to the user who just changed it. This document owns both decisions.
`performance.md` owns how they show up in Core Web Vitals.

**Detect first** (`variants.md`): the installed Next version and whether `cacheComponents`
is on. The two models below are different enough that code correct in one is wrong in the
other.

**Status (v16.4, October 2026):** Next.js recommends Cache Components for every app.
`create-next-app` turns it on together with Partial Prefetching, and v17 makes it the
default. Model B is now the previous model: maintain it in repos that haven't migrated, and
plan the migration as an R&D item (the official `next-cache-components-adoption` skill
sequences it).

---

## Rendering modes

`next build` prints one per route. Read it after every change to a route.

| Symbol | Mode | Means |
| --- | --- | --- |
| ○ | Static | Rendered at build (or on revalidation), served from cache. Fastest TTFB |
| ● | SSG with params | Static, generated per `generateStaticParams` entry |
| ◐ | Partial Prerender | Static shell served instantly, dynamic holes streamed in the same response (Cache Components) |
| ƒ | Dynamic | Rendered per request |

**Target: as static as the data allows.** Marketing, docs, catalogue and listing pages
should be ○/● or ◐. A page that is dynamic only because one small widget reads a cookie
should be ◐: a static shell with that widget in a `<Suspense>` hole. It should not be ƒ
for the whole page.

**Streaming is how dynamic stays fast.** `loading.tsx` and `<Suspense>` boundaries let the
server send the shell immediately and stream slower parts as they resolve. Put the
boundary around the slow thing, not around the page (`performance.md`).

---

## The caches (what each one is, which one you are touching)

| Layer | Where | Lifetime | You control it with |
| --- | --- | --- | --- |
| Request memoization | Server, one render pass | One request | Automatic for `fetch` GETs; `React.cache()` for everything else |
| Data / function cache | Server (or remote handler) | Until it expires or is revalidated | `'use cache'` + `cacheLife` + `cacheTag` (Cache Components); `fetch` options / `unstable_cache` (model B) |
| Prerendered output (route cache) | Server/CDN | Until revalidated or redeployed | Follows from the above: a route with no runtime data is prerendered |
| Client router cache | Browser memory | Session; `staleTimes` | `<Link>` prefetch, `router.refresh()`, `refresh()` from an action, revalidation from an action |

### Request memoization with `React.cache`

`generateMetadata`, the layout, the page and three components might all need the same
record. `fetch` GETs dedupe automatically within one render. **Calls through axios, a DB
driver or an SDK do not.** Wrap every data-access read in `React.cache`:

```ts
// lib/server/products.ts
import 'server-only';
import { cache } from 'react';
export const getProduct = cache(async (id: string) => api.get(`/products/${id}`));
```

> **Trap:** `generateMetadata` and `page.tsx` both call an un-memoized `getProduct(id)`,
> so every request hits the backend twice for the same record. It is invisible in the UI
> and doubles backend load on every product view.

`React.cache` is per request and never shared between users. It is safe for personalised
reads. It is **not** a persistent cache.

---

## Choosing a caching strategy

Decide per piece of data, not per page. For every read the change touches, walk these
questions in order and stop at the first "yes". The scopes and APIs named here are defined
in the sections below.

| # | Question | If yes |
| --- | --- | --- |
| 1 | Is it a constant: a config file, a JSON import, a value fixed at build? | Import it or read it at module scope. It prerenders with no directive |
| 2 | Does it vary by user, session, tenant, role or permission? | Skip to 5 |
| 3 | Is it shared by everyone and changed by a known event (CMS publish, admin edit, Express webhook)? | `'use cache'` + `cacheLife('max')` + `cacheTag`. The event invalidates it: `revalidateTag(tag, 'max')`, or `updateTag` in the action that wrote it |
| 4 | Is it shared by everyone, and is some staleness acceptable? | `'use cache'` + the `cacheLife` profile matching how stale **the business** allows + `cacheTag`, so a write can still expire it early |
| 5 | Is it per user and must it be fresh on every request (balances, stock, permissions, anything security-relevant)? | No cache. Read it in a component inside `<Suspense>` |
| 6 | Is it per user, tolerant of brief staleness, with a read that needs the user's cookie (the default for the Express DAL)? | `'use cache: private'` + `cacheLife`. Stored in that user's browser only |
| 7 | Is it per user, expensive, needed on the server across requests, **and** can the backend be called without the user's cookie? | Plain `'use cache'` keyed by the user id, only under the four rules in "Session-derived data in a shared scope" |

Then write the result down. The Phase 2 scope statement (`development-process.md`) gets a
**cache map**, one row per read:

| Data | Varies by | Scope | `cacheLife` | Tags | Invalidated by |
| --- | --- | --- | --- | --- | --- |
| Category list | — | `'use cache'` | `max` | `categories` | Admin webhook → `revalidateTag('categories', 'max')` |
| Product detail | — | `'use cache'` | `hours` | `product:{id}` | `updateProduct` action → `updateTag` |
| "Recommended for you" | session | `'use cache: private'` | `minutes` | — | Expires by `cacheLife` |
| Account balance | user | none, inside `<Suspense>` | — | — | — |

A row whose "Varies by" is a user and whose scope is a plain `'use cache'` is a review finding,
unless rule 7 applies and the row says so.

---

## Model A — Cache Components on (`cacheComponents: true`, v16 baseline)

**Everything is dynamic unless cached, and everything that isn't runtime data is
prerendered.** The compiler requires you to decide, for each piece of data, one of:

1. **Cache it**: `'use cache'` in the function or component.
2. **Stream it per request**: read it inside a component wrapped in `<Suspense>`.

Reading runtime data (`cookies()`, `headers()`, `searchParams`, `connection()`, an uncached
`fetch`) outside `<Suspense>` and outside a cache scope fails the build. That is the
point: no route goes dynamic by accident.

```tsx
import { Suspense } from 'react';
import { cacheLife, cacheTag } from 'next/cache';

async function getCategory(slug: string) {
  'use cache';
  cacheTag(`category:${slug}`);
  cacheLife('hours');
  return api.get(`/categories/${slug}`);           // shared by all users — must not vary by user
}

export default async function CategoryPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const category = await getCategory(slug);        // in the static shell
  return (
    <>
      <CategoryHeader category={category} />
      <Suspense fallback={<CartBadgeSkeleton />}>
        <CartBadge />                              {/* reads cookies() — streamed per request */}
      </Suspense>
    </>
  );
}
```

### The three cache scopes

| Directive | Stored where | Shared? | May read cookies/headers? | Use for |
| --- | --- | --- | --- | --- |
| `'use cache'` | Prerendered into the static shell when it can be. At runtime: an in-memory, per-instance, best-effort store (evicted under pressure, gone between serverless invocations) | All users | **No**, it throws. Read outside and pass a non-secret value in | Catalogue, content, config, anything identical for everyone |
| `'use cache: remote'` | A durable cache handler shared by every instance (`deployment-and-config.md`) | All users | No | Shared data computed at request time that is expensive **and** has a high hit rate. Each read is a network round trip, so at a low hit rate it is slower than no cache |
| `'use cache: private'` | The user's browser only, never the server | No | Yes: `cookies()`, `headers()`, `searchParams` (not `connection()`) | Personalised data that tolerates brief staleness. It can then join the prefetch |

**Arguments and closed-over values are the cache key.** They must be serializable.
`children`/JSX pass through without becoming part of the key.

**Keys and tags are stored in plain text.** Arguments, closed-over values and `cacheTag`
strings aren't hashed, in the default store or in a remote one. Key on stable ids. Never put
a token, cookie, email, password or other personal detail in an argument or a tag.

**`'use cache'` at the top of a file caches every export in it.** Never put it at the top of a
DAL module that also exports per-user reads. Put the directive inside each function that
should be cached.

**A deploy empties every cache.** Entries are keyed by build id, so even `remote` entries don't
carry over to a new deployment. Expect a cold start after each deploy, and never treat
`'use cache'` as durable storage.

### Session-derived data in a shared scope

The official docs show passing a user id into a plain `'use cache'` function. The id becomes
part of the key, so each user gets their own entry, and a tag like `notes:{userId}` can
expire it. That is safe **only when all four rules hold**. Break one and it is a cross-user
leak:

1. **The cached function is not exported.** An exported getter resolves the current user
   itself (a session read through the DAL) and passes `user.id` in. No caller can request
   another user's entry by passing a different id.
2. **The id is the only identity input.** Nothing inside the scope reads identity any other
   way: no module variable, no header, no "current user" helper.
3. **No credential in the key.** The backend call inside doesn't need the user's cookie or
   token, because that value would become part of a plain-text server-side key. In the MERN
   default, a DAL that forwards the session cookie to Express, this rule fails, so use
   `'use cache: private'` or no cache.
4. **It is tagged per user, and every write expires it** (`updateTag('notes:' + userId)`).

```ts
// features/notes/server/queries.ts
import 'server-only';
import { cacheLife, cacheTag } from 'next/cache';

export async function getMyNotes() {                // exported: resolves the user itself
  const user = await requireUser();                 // DAL session read, React.cache'd
  return notesByUserId(user.id);
}

async function notesByUserId(userId: string) {      // NOT exported
  'use cache';
  cacheTag(`notes:${userId}`);
  cacheLife('minutes');
  return internalApi.get(`/users/${userId}/notes`); // service credential, not the user's cookie
}
```

> **Trap:** passing the forwarded cookie or a bearer token into a `'use cache'` function "so
> the backend call is authenticated". It works. It also stores the token in plain text as
> part of a server-side key, and the entry outlives the session it belonged to. Per-user
> reads that need the user's credential are `'use cache: private'` or uncached.

### `cacheLife`

**Every cache directive gets a `cacheLife`.** Without one the `default` profile applies, which
is rarely the decision you meant. Built-in profiles (v16.4; check the installed version's
`cacheLife` reference):

| Profile | `stale` | `revalidate` | `expire` |
| --- | --- | --- | --- |
| `default` | 5 min | 15 min | never |
| `seconds` | 30 s | 1 s | 60 s |
| `minutes` | 5 min | 1 min | 1 h |
| `hours` | 5 min | 1 h | 1 day |
| `days` | 5 min | 1 day | 1 week |
| `weeks` | 5 min | 1 week | 30 days |
| `max` | 5 min | 30 days | 1 year |

- **`stale`** is how long the browser reuses the entry without asking the server.
- **`revalidate`** is when the server starts refreshing in the background while it still
  serves the old entry.
- **`expire`** is the longest an entry may be served at all. After it, the next request waits
  for fresh data.

Custom: `cacheLife({ stale, revalidate, expire })`, or a named profile in `next.config` under
`cacheLife`. **Choose by how stale the data may be for the business, not by how often it
changes.** Pair every long lifetime with a tag so mutations can expire it early.

- **Short-lived caches are not prerendered.** The `seconds` profile, `revalidate: 0`, or an
  `expire` under 5 minutes turns the scope into a dynamic hole instead of part of the static
  shell. If it must be in the shell, give it a longer life and a tag.
- **`stale` decides whether a scope can be prefetched.** Keep it at the profile default
  (5 minutes) or above for anything that should be ready before a click. Very short `stale`
  values drop the scope out of prefetching (the docs give 30 s for per-link prefetching and
  5 minutes for the App Shell; confirm against the installed version).

### Migrating segment config

Under Cache Components, `export const dynamic`, `export const revalidate` and
`export const fetchCache` don't apply. Replace them with `'use cache'` + `cacheLife` at the
data or component level. Don't leave them in place as documentation; they mislead.

### Keeping routes static on purpose, and other v16.3+ controls

- **`export const ensureStatic = 'shell' | 'prefetch' | 'navigation'` (v16.4)** on a page or
  layout fails the build if dynamic content enters that route. Put `'navigation'` on
  marketing, docs and catalogue layouts. Then a later per-user widget can't turn them into
  per-request renders without someone deciding to.
- **`export const instant = false` (v16.3+)** opts a segment out of instant-navigation
  validation. Use it as a temporary, ticketed marker while migrating a route, not as a fix.
- **`await navigation()` and `await prefetch()` from `next/cache` (v16.4)** keep expensive
  cached work out of prefetches. `navigation()` defers it until the user actually navigates.
  `prefetch()` keeps it out of the shell until an explicit `<Link prefetch>`. Use them for the
  tail of a page (a long thread, a large related list) that every visible link would
  otherwise preload.
- **Random values and timestamps** (`Math.random()`, `Date.now()`, `crypto.randomUUID()`) in
  render must be either per request (`await connection()` first, inside `<Suspense>`) or
  cached on purpose. The dev overlay names the call.
- **GET Route Handlers follow the same prerender rules as pages** under Cache Components.

---

## Model B — Cache Components off (v15, v14, or v16 not yet migrated)

The route is static or dynamic **as a whole**. It turns dynamic the moment anything in it
calls `cookies()`, `headers()`, reads `searchParams`, calls `connection()`/`unstable_noStore()`,
uses `draftMode()`, or makes an uncached `fetch`.

| Tool | Effect |
| --- | --- |
| `fetch(url, { cache: 'force-cache' })` | Cache indefinitely (v15+ default is **not** cached) |
| `fetch(url, { next: { revalidate: 300, tags: ['products'] } })` | Time-based + tag-based cache for that request |
| `fetch(url, { cache: 'no-store' })` | Never cache; makes the route dynamic |
| `export const revalidate = 300` | ISR for the segment |
| `export const dynamic = 'force-static' \| 'force-dynamic'` | Override detection, rarely right. `force-static` makes `cookies()` return empty, which is a silent auth bug |
| `unstable_cache(fn, keyParts, { tags, revalidate })` | Cache non-`fetch` data (DB, axios) |

> **Trap (v14 → v15 upgrade):** v14 cached every `fetch` by default; v15 caches none by
> default. An upgraded app that never set cache options flips from "everything cached
> forever" to "everything fetched per request". Pages that were static go dynamic, and
> TTFB and backend load rise with no code change. After the upgrade, compare the build's
> route-mode output against the pre-upgrade build.

> **Trap:** one `cookies()` call in the root layout (to read a theme or locale) makes
> **every route in the app** dynamic in model B. Read per-user values in the smallest
> component that needs them. On v16, move to model A, where that component becomes a
> `<Suspense>` hole and the rest stays static.

---

## Revalidation: which API, where

| API | Where it can be called | Behaviour | Use for |
| --- | --- | --- | --- |
| `updateTag(tag)` (v16) | Server Actions only | Expires immediately; the next read waits for fresh data | The user who mutated must see their own write: profile edit, cart, settings |
| `revalidateTag(tag, 'max')` (v16 needs both args) | Server Actions, Route Handlers | Stale-while-revalidate: serve stale, refresh in background | Content others will see "soon": CMS publish, catalogue update, webhook from Express |
| `revalidateTag(tag)` (v15) | Server Actions, Route Handlers | Purges tag | v15 repos only. A type error in v16 |
| `revalidatePath(path, type?)` | Server Actions, Route Handlers | Purges a path's rendered output | When data isn't tagged. Prefer tags; paths are coarse |
| `refresh()` from `next/cache` (v16) | Server Actions | Refreshes the client router for the current page | Uncached dynamic data changed and the current view must re-render |
| `router.refresh()` | Client | Re-fetches the current route's RSC payload | After a client-side mutation that didn't go through an action |

**Every mutation states what it invalidates.** A Server Action that writes and doesn't call
`updateTag`/`revalidateTag`/`revalidatePath`/`refresh` is a stale-UI bug waiting for the
first user who notices.

### Tag naming

Use one convention per repo, built from the entity, the id, and a list tag:

```
product:{id}       a single record
products           any list/search containing products
user:{id}:orders   a per-user collection (only meaningful with private cache or uncached reads)
```

Put tag strings in one module (`lib/server/cache-tags.ts`) as functions, so the reader and
the mutator can't drift apart by a typo.

### Invalidation from the Express backend

When the source of truth changes outside Next (an admin panel, a job, another client), the
backend calls a Route Handler that is **authenticated with a shared secret** and calls
`revalidateTag(tag, 'max')`. It must never be an open endpoint, because anyone could
force cache misses on every page. On a self-hosted fleet with more than one instance,
revalidation only reaches all instances with a shared cache handler
(`deployment-and-config.md`).

---

## Static params

`generateStaticParams` pre-renders known dynamic segments at build. Use it for the
**top N** (popular products, all docs pages, all locales), not for every record. A build
that pre-renders 200,000 pages is a deploy-time problem. Unlisted params render on first
request and are cached afterwards, unless `dynamicParams = false` (model B), which turns
them into 404s. Under Cache Components, an unlisted param is served the route's App Shell
at once and upgraded to the concrete page in the background for the next visitor.

---

## Client router cache and prefetching

- `<Link>` prefetches routes in the viewport on production builds. Static routes prefetch
  fully, and dynamic routes prefetch down to the nearest `loading.tsx`. That is one reason
  every dynamic segment should have a `loading.tsx` or Suspense boundary.
- Since v15, page segments of dynamic routes aren't reused from the client cache by default
  (`staleTimes.dynamic` = 0), so back and forward navigation re-renders them. Opt in with
  `experimental.staleTimes` only with a reason.
- After a Server Action calls `updateTag`/`revalidatePath`/`refresh`, the client cache for
  affected routes is invalidated. You don't need a manual `router.refresh()` as well.
- **Partial Prefetching (v16.3+, `partialPrefetching: true`).** Set it explicitly next to
  `cacheComponents`; leaving it unset logs a warning. Each visible `<Link>` then prefetches
  the destination's App Shell, one shared by every link to that route. `prefetch={true}` adds
  a per-link prefetch that also resolves that link's `params`/`searchParams`. It costs one
  server invocation per link, so use it on the few links worth it, not on a list of 200.

---

## Personalised data: the rule that never bends

**Data that varies by user, session, tenant, role or permission is never stored in a shared
cache scope and never rendered into static output.** It is read per request inside
`<Suspense>` (model A), on a dynamic route (model B), or in `'use cache: private'`.

> **The failure this prevents:** a "recently viewed" or "my account" component reads the
> user's data inside a shared cache scope, or on a route forced static. The first visitor's
> render is cached. Every later visitor, including anonymous ones, sees the first visitor's
> name, orders or address until the cache expires. It produces no error and passes every
> single-session test. It is caught only by checking with **two different sessions**
> (`development-process.md` Phase 6), which is why that check is mandatory.

---

- [ ] Confirmed which model applies (Cache Components on/off, version) before writing cache code.
- [ ] The scope statement has a cache map: data, varies by, scope, `cacheLife`, tags, invalidated by.
- [ ] No token, cookie, email or other personal detail in a cache argument or a tag.
- [ ] Per-user data in a plain `'use cache'` meets all four rules in "Session-derived data in a shared scope".
- [ ] No `'use cache'` at the top of a file that also exports per-user reads.
- [ ] Routes meant to stay static carry `ensureStatic` (v16.4).
- [ ] Each touched route renders in the intended mode in `next build` output (○/●/◐/ƒ).
- [ ] A route isn't dynamic as a whole because of one small per-user widget.
- [ ] Every non-`fetch` read used more than once per request is wrapped in `React.cache`.
- [ ] Every cached scope has a deliberate `cacheLife` and a tag that mutations invalidate.
- [ ] No session-derived value enters a shared `'use cache'` scope; personalised caching uses `private`.
- [ ] Every mutation calls the right revalidation API (`updateTag` for read-your-writes in v16).
- [ ] v16: `revalidateTag` has two arguments; no `unstable_cache` in new code.
- [ ] Revalidation webhooks are authenticated with a shared secret.
- [ ] `generateStaticParams` covers the top N, not every record.
- [ ] Verified on `next build && next start`, with a second session for anything personalised.
