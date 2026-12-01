# Waterfalls and unnecessary rendering

A Next.js page is usually slower than its data for one of two reasons. It **waits in a line
it didn't need to** (a waterfall), or it **does the same work again** (an unnecessary
render). Neither fails a build, a type-check or a test. Both show up as TTFB, LCP and INP in
`performance.md`'s budget. This document owns how to find and remove them.
`rendering-and-caching.md` owns what is cached, `server-client-boundary.md` owns what runs
where, and `performance.md` owns the budget and how to measure it.

---

## Part 1 — Network waterfalls

A waterfall is a request that starts only after another one finishes, when nothing forced
that order. Total time becomes the **sum** of the requests instead of the slowest one.

### The six shapes

| # | Shape | Where it hides | Fix |
| --- | --- | --- | --- |
| 1 | Sequential awaits | Two `await`s in a row in one component, where the second doesn't use the first's result | Start both, then await. Or two components in two `<Suspense>` boundaries |
| 2 | Parent → child | A parent awaits its data, then renders a child that only now starts its own request | Start the child's request early (preload), or pass the child a promise instead of a value |
| 3 | Layout → page | A layout awaits runtime or uncached data, or `params`, at its top level | Push the await into a component inside `<Suspense>`, so the page and `loading.tsx` aren't held |
| 4 | Server → client | A client component fetches in `useEffect` after JS download and hydration | Fetch on the server. Pass the data, or the promise, as a prop |
| 5 | N + 1 | A list where each row awaits its own detail call | One batch call, or the list response carries the fields the row needs |
| 6 | Dependent chain | B genuinely needs A's result | Make A fast (cache it), paint A's part immediately, stream B behind `<Suspense>`, or have the backend return both |

### 1. Sequential awaits

```tsx
// waterfall: getOrders waits for getUser for no reason
const user = await getUser(id);
const orders = await getOrders(id);

// parallel: both in flight at once
const [user, orders] = await Promise.all([getUser(id), getOrders(id)]);
```

Better still, when the two reads feed different parts of the page, use **two components,
each awaiting its own data inside its own `<Suspense>`**. They start together, and the fast
one paints without waiting for the slow one.

`Promise.all` rejects if either call fails. When one section may fail without taking the page
down, give it its own component, `<Suspense>` and error boundary (`error.tsx`, or a
component-level boundary such as `catchError` on v16.4; check the bundled docs for its
signature). Otherwise use `Promise.allSettled` and render the failure state.

### 2. Parent → child

```tsx
// waterfall: the reviews request starts only after getProduct resolves
export default async function Page({ params }: PageProps<'/products/[id]'>) {
  const { id } = await params;
  const product = await getProduct(id);
  return (<><ProductView product={product} /><Reviews productId={id} /></>);
}
```

Two fixes, depending on where you want the data read:

```tsx
// a) pass a promise: started before the await, resolved where it renders
export default async function Page({ params }: PageProps<'/products/[id]'>) {
  const { id } = await params;
  const reviews = getReviews(id);               // started, not awaited
  const product = await getProduct(id);
  return (
    <>
      <ProductView product={product} />
      <Suspense fallback={<ReviewsSkeleton />}>
        <Reviews reviews={reviews} />           {/* await it (server) or use() it (client) */}
      </Suspense>
    </>
  );
}
```

```tsx
// b) preload: the component keeps reading its own data; the page only starts it early
// features/products/components/reviews.tsx
export const preloadReviews = (id: string) => { void getReviews(id); };
export async function Reviews({ productId }: { productId: string }) {
  const reviews = await getReviews(productId); // same call; reuses the in-flight request
  /* … */
}
// page.tsx: call preloadReviews(id) before `await getProduct(id)`
```

Preloading only works if the second call reuses the first. That means `fetch` memoization,
`React.cache` around the DAL function (axios, DB drivers, SDKs), or `'use cache'` /
`'use cache: private'` under Cache Components. Keep the preload function next to the
component that consumes the data, so moving or deleting the component takes it along.

### 3. Layout → page

Layouts and pages in a segment render in parallel. A layout that awaits runtime data
(`cookies()`, `headers()`, an uncached fetch) at its top level breaks that. Navigation waits
for the layout, and the segment's own `loading.tsx` can't cover it, because `loading.tsx`
sits **inside** the layout. Under Cache Components the build flags it.

The same applies to `params`. Pass the promise down instead of awaiting it at the top:

```tsx
// app/shop/[slug]/layout.tsx — not async; never awaits params at the top
export default function Layout({ children, params }: LayoutProps<'/shop/[slug]'>) {
  return (
    <div>
      <Sidebar />
      <Suspense fallback={<HeadingSkeleton />}>
        {params.then(({ slug }) => <ShopHeading slug={slug} />)}
      </Suspense>
      {children}
    </div>
  );
}
```

The session is the most common case. Read the user in the component that shows them (the
header's user menu), inside `<Suspense>`, not at the top of the layout. Authorization stays
at the data, not in the layout (`auth-and-security.md`).

### 4. Server → client

A `useEffect` fetch runs in this order: HTML, then JS download, then hydration, then the
request, then a second render. The data arrives at least one full round trip after it could
have been in the HTML. Fetch on the server, and pass the data or the promise
(`server-client-boundary.md`).

When the client genuinely has to fetch (polling, infinite scroll, data that depends on
client-only state), use TanStack Query seeded from the server (`state-management.md`), and
avoid the client-side waterfalls:

- **Prefetch the first page on the server** and hydrate it. Don't render an empty state and
  then fetch.
- **Several queries in one component start together.** Use `useSuspenseQueries` (or
  `useQueries`), not two `useSuspenseQuery` calls in a row. Each one suspends before the next
  line runs, so the second request starts only after the first finishes.
- **Don't hide a fetch inside a lazily loaded component.** `next/dynamic` loads the chunk, and
  only then does the component start its request: two round trips. Start the data on the
  server and pass it in, or load the data and the chunk in parallel.
- **Server Actions are not a read API.** Actions from one client are dispatched one at a
  time, so reads through actions queue behind each other and skip caching. Read on the
  server, or through a Route Handler if the client must poll.

### 5. N + 1

`orders.map(o => <OrderRow id={o.id} />)`, where each `OrderRow` awaits `getOrder(o.id)`, makes
N requests to the Express API. They run concurrently at best, and each pays per-request
latency and backend load. `React.cache` dedupes **identical** calls; it doesn't batch
different ids. Fix it at the contract: the list endpoint returns the fields the row needs, or
a batch endpoint (`GET /orders?ids=…`) is called once. If neither exists, raise it with the
backend (`../backend-development-process/`) rather than shipping the N + 1.

### 6. Dependent chain

When B genuinely needs A (`getUser` → `getOrg(user.orgId)`), work through these in order:

1. Ask whether the backend can return both in one call. A BFF-shaped endpoint is often the
   real fix.
2. Cache A if it is shared or slow-changing (`rendering-and-caching.md`).
3. Start everything that doesn't depend on A **before** awaiting A.
4. Paint what depends only on A as soon as A resolves, and stream B behind `<Suspense>`.

### Other waterfalls

- **Calling your own Route Handler from a Server Component** is an HTTP hop to yourself. Call
  the DAL function directly.
- **`router.refresh()` after a Server Action that already revalidated** is a second round
  trip for data the action response already carried (Part 3).
- **Redirect chains** (proxy redirect → page redirect → login redirect) cost a round trip
  each. Resolve a redirect in one place: `next.config` redirects, or `proxy.ts`.
- **Asset waterfalls:** a font discovered from CSS, or an LCP image discovered late (a CSS
  background, an image rendered by a client component after hydration). The fixes are in
  `performance.md`: `next/font`, and `next/image` on the server with the hero rules.
- **Navigation waterfalls:** a dynamic route with no `loading.tsx` or `<Suspense>` can't be
  prefetched past its layout, so the click waits for the full server render.
  Instant-navigation validation (v16.3+) flags these routes (`rendering-and-caching.md`).

### Finding waterfalls

| Tool | What it shows |
| --- | --- |
| `logging: { fetches: { fullUrl: true } }` in `next.config` (dev) | Every server `fetch`: its URL, timing and cache result, in the terminal. axios and DB calls don't appear; time those in the DAL |
| MCP `get_request_insights` (needs `experimental.requestInsights`) | Per-request timelines, server fetches and cache behaviour (`mcp-servers.md`) |
| OpenTelemetry spans via `instrumentation.ts` (production) | Server spans per request. A staircase is a waterfall (`deployment-and-config.md`) |
| Browser DevTools Network panel, waterfall and "Initiator" columns | Client waterfalls: a request that starts only after a JS chunk or another request |
| The greps below | Candidates to read. Each needs a human look |

```bash
# layouts that await anything — candidates for shape 3
grep -l "await" $(find app src/app -name 'layout.tsx' 2>/dev/null) 2>/dev/null
# server files with several awaits — read top-down for shapes 1 and 2
grep -rcE "\bawait\b" app src/app features 2>/dev/null | awk -F: '$2 >= 2'
# client components that fetch in an effect — shape 4
grep -rlE "^['\"]use client" app src components features 2>/dev/null \
  | xargs -r grep -l "useEffect" | xargs -r grep -lE "fetch\(|axios|api\."
# two suspense queries in one file — client shape 1
grep -rc "useSuspenseQuery(" app src components features 2>/dev/null | awk -F: '$2 >= 2'
```

---

## Part 2 — Unnecessary rendering

### On the server

| Waste | Fix |
| --- | --- |
| The same record fetched twice in one request (`generateMetadata` + page, layout + page) | `React.cache` around every DAL read (`rendering-and-caching.md`) |
| A route rendered per request that could be static | Cache or `<Suspense>` the dynamic part; `ensureStatic` keeps it static (v16.4) |
| `revalidatePath('/', 'layout')` or a broad tag after a narrow write | Revalidate the narrowest tag. Everything under a revalidated path re-renders |
| `router.refresh()` to update one value | Revalidate the tag in the action. A refresh re-renders the whole route's server tree |
| `template.tsx` where `layout.tsx` would do | A template re-mounts on every navigation: state, effects and render. Use it only when that reset is the point |
| Expensive parallel-route slots that are rarely shown | Slots render whether or not they are displayed. Keep hidden slots cheap, or put their data behind `<Suspense>` |
| URL state used for client-only UI (open panel, selected tab) via `router.push` | Each push is a server round trip that re-renders the segment. Keep UI-only state local, or write the URL with `window.history.pushState`/`replaceState` (Next syncs it with `useSearchParams` without a server request), or `nuqs` with `shallow: true` |

### In the browser

Every client component renders twice on first load (server HTML, then hydration), then again
on every state change in it or above it. The fewer client components there are, the less
there is to re-render, so `server-client-boundary.md` comes first. After that, in order of
impact:

1. **Keep state where it is used.** State lifted into a page-level client wrapper re-renders
   everything under it on every keystroke. Move it down to the smallest component that reads
   it.
2. **Pass static content as `children`.** When a stateful wrapper re-renders, the `children`
   elements it received from its parent are the same objects, so React skips them. Move
   state down; lift content up.
3. **Split contexts by how often they change.** One context holding
   `{ user, theme, cartCount, searchText }` re-renders every consumer on each keystroke. Give
   fast-changing values their own context, or use a store with selectors
   (`useStore((s) => s.count)`, `useShallow`) (`state-management.md`).
4. **Derive, don't sync.** A value that can be computed from props or state is computed during
   render. `useEffect(() => setX(f(y)), [y])` renders twice, and chains of them cascade.
5. **Uncontrolled forms by default.** A `<form action>` reading `FormData`, or the repo's form
   library in uncontrolled mode, doesn't re-render on every keystroke. Control an input only
   for live validation or dependent fields.
6. **Stable keys.** Use the record id. Index keys on reorderable lists, and
   `Math.random()`/`crypto.randomUUID()` keys, make React remount rows: state is lost and the
   DOM rebuilt.
7. **`useSearchParams` in a leaf, inside `<Suspense>`.** Read high in the tree on a static
   route, it makes everything up to the nearest boundary render on the client.
8. **Defer, don't block.** Heavy non-urgent updates (filtering a long list) go in
   `startTransition` or `useDeferredValue`. Long lists are virtualized (`performance.md`, INP
   playbook).
9. **Memoize last.** With the React Compiler on (`variants.md`), don't hand-memoize. With it
   off, use `memo`/`useMemo`/`useCallback` only for a re-render the profiler measured, and
   only with stable props. An inline object or arrow-function prop defeats `memo`.

> **Trap:** a `FiltersProvider` around the whole dashboard that holds the search box's text.
> Every keystroke re-renders the table, the chart and the sidebar, and INP fails on exactly
> the screen people type into. Keep the input's text local to the search box, and publish only
> the debounced, committed value (to the URL or a narrow store).

**Finding them:** React DevTools Profiler. Record the interaction, turn on "Highlight updates
when components render", and read "Why did this render?". Use the Chrome Performance panel
for long tasks. Measure the interaction (INP) before and after the fix, the same way
(`performance.md`).

---

## Part 3 — Mutations in one round trip

A Server Action's response carries the updated RSC payload for whatever it revalidated, so a
well-formed mutation costs one round trip:

- **Revalidate inside the action** (`updateTag` / `revalidateTag`). Don't follow it with
  `router.refresh()` or a client re-fetch.
- **Redirect from the action** with `redirect()`, rather than `router.push` after it resolves.
- **Show the result instantly with `useOptimistic`**, and let the server response replace it.
- **Don't fire several actions in parallel** expecting concurrency. They are dispatched one
  at a time. Send one action that does the batch.

---

## Checklist

- [ ] No two independent `await`s in sequence. Independent sections fetch in their own `<Suspense>`.
- [ ] No layout awaits runtime data, uncached data or `params` at its top level.
- [ ] No `useEffect` fetch for data that exists at request time. Client islands receive data or promises.
- [ ] Several client queries in one component start together (`useSuspenseQueries`).
- [ ] No N + 1: list rows don't each call the backend.
- [ ] Dependent reads start all independent work first, and stream the dependent part behind `<Suspense>`.
- [ ] Every DAL read is wrapped in `React.cache`; nothing is fetched twice per request.
- [ ] No `router.refresh()` after an action that revalidated. Revalidation uses the narrowest tag.
- [ ] UI-only state isn't pushed through `router.push`.
- [ ] Client state lives in the lowest component that uses it. Contexts are split by update frequency.
- [ ] Derived values are computed in render, not synced with effects. Keys are record ids.
- [ ] Memoization only with the compiler off and a measured re-render.
- [ ] Measured before and after: server timing (fetch logs, request insights or spans) and the interaction (Profiler, INP).
