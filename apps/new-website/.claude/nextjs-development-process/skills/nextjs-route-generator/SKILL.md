---
name: nextjs-route-generator
description: Scaffold a new App Router route segment in the team's Next.js repos — server-only data-access function, async Server Component page, loading and Suspense boundaries, error and not-found files, client islands, Server Action with zod schema and revalidation, metadata, static params, and navigation registration — generated in dependency order so the pieces agree. Use when adding a new page or feature route under `app/` in a repo already detected (via `variants.md`) as App Router. Do NOT use in a Pages-Router-only repo or for a route added to `pages/` — that is maintenance, not generation. Do NOT use for a single component or a one-line change to an existing route — use `nextjs-developer`. Do NOT use before detecting the Next version and whether `cacheComponents` is on; the caching code it generates differs by both.
---

# Next.js route generator

A new route is up to nine artifacts that must agree with each other — the data function the
page calls, the boundaries that stream it, the action that mutates it and the tag that
action revalidates. Generate them in order. A route that is generated out of order tends to
end up as one `'use client'` page that fetches in `useEffect`, which is the shape this
generator exists to prevent.

## Do this first

1. **Read `development-process.md` and `variants.md`.** Run the detection commands.
2. **Open a sibling route segment** — the whole folder: `page.tsx`, `loading.tsx`, `error.tsx`,
   any `_components/`, the DAL function it calls, the action it uses. Copy that shape.
3. **Write the scope statement** including the two decisions from `nextjs-developer`: where each
   piece runs, and how fresh each piece of data must be.

## Detect before generating

| Question | How to check |
| --- | --- |
| Next version | `grep '"next":' package.json` — v16: async params mandatory, `revalidateTag(tag, profile)`, `proxy.ts` |
| Cache Components | `grep -n cacheComponents next.config.*` — on: `'use cache'` + Suspense rules; off: fetch options / segment config |
| DAL location and shape | `ls lib/server src/lib/server features/*/server 2>/dev/null` — match where sibling data functions live |
| Action location | colocated `actions.ts` in the segment vs `features/<x>/actions.ts` — match the sibling |
| Route groups / layouts in play | `find app -maxdepth 3 -name 'layout.tsx'` — which layout will wrap the new route, and what it already fetches |
| Navigation source | `grep -rn "href=\"/" components app \| head` — a nav config array vs inline links |

## Generation order

| # | Artifact | Runs on | Notes |
| --- | --- | --- | --- |
| 1 | DAL function | server | `import 'server-only'`; calls the Express API with the forwarded cookie (or the detected data source); returns a typed DTO, never the raw response; authorises here. Wrap reads used twice per request in `React.cache`. Add `'use cache'` + `cacheTag` only if the data is not per-user (per-user data: rules 5–7 of "Choosing a caching strategy" in `rendering-and-caching.md`) |
| 2 | `page.tsx` | server | `async`; `const { id } = await params`; validate params; call the DAL; `notFound()` on missing. No `'use client'` |
| 3 | `loading.tsx` and/or `<Suspense>` | server | Skeleton matches the final layout's dimensions (CLS) and is exported next to the component it stands in for (`ui-and-styling.md`). Wrap each independently slow or per-request section in its own Suspense rather than blocking the page. No await of runtime data or `params` at the top of a layout (`waterfalls-and-rendering.md`) |
| 4 | `error.tsx` + `not-found.tsx` | client / server | `error.tsx` must be `'use client'` and takes `{ error, reset }`. Do not render `error.message` to users in production |
| 5 | Client islands | client | `_components/<name>.tsx` with `'use client'`, the smallest interactive leaf; props serialisable; server content via `children` |
| 6 | Server Action + zod schema | server | `'use server'`; parse with zod; authN + authZ; call the backend; `updateTag` (read-your-writes) or `revalidateTag(tag, 'max')`; return a typed `{ ok, errors }` state for `useActionState`; `redirect()` outside any `try/catch` |
| 7 | `generateMetadata` | server | Reuses the step-1 function (memoised by `React.cache`) — no second backend call. Public routes only need canonical + OG; private routes get `robots: { index: false }` |
| 8 | `generateStaticParams` | build | Only for a bounded, public, non-personal param set. Omit for user-specific routes |
| 9 | Navigation registration | — | Add the link to the nav config / menu / breadcrumbs where siblings are registered |

Illustrative shape of steps 1–2 — copy the structure, take names from the sibling:

```tsx
// features/orders/server/get-order.ts
import 'server-only';
import { cache } from 'react';
import { backend } from '@/lib/server/backend'; // forwards the session cookie

export const getOrder = cache(async (id: string) => {
  const res = await backend(`/v1/orders/${id}`);
  if (res.status === 404) return null;
  return toOrderDto(await res.json());
});

// app/(app)/orders/[id]/page.tsx
export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const order = await getOrder(id);
  if (!order) notFound();
  return <OrderView order={order} />;
}
```

> **Trap:** a full route built, reviewed and passing its tests — but never linked from the
> navigation, the breadcrumbs or the page that should lead to it. It is reachable only by
> typing the URL, so nobody finds it, and the next developer assumes it is live and builds on
> it. Step 9 is part of generation, not an afterthought once the page "looks done".

> **Trap:** generating the page as one `'use client'` file because the route has one
> interactive control. The entire tree — markup, formatting helpers, the data-fetching logic
> moved into `useEffect` — ships as client JS, the data loads after hydration instead of with
> the HTML, and LCP moves by the length of a round trip. Extract the control as a client
> island (step 5) and keep the page on the server.

> **The failure this prevents:** an action that writes successfully but revalidates nothing
> (step 6 without a tag). The mutation returns OK, the page still shows the old value, and the
> bug report reads "save doesn't work" when save worked fine.

## Hard rules

- **The page is a Server Component.** Interactivity lives in step-5 islands only.
- **One DAL function per backend read**, server-only, typed DTO out. Components never call
  `fetch` against the backend directly.
- **Every action validates with zod and authorises itself.** The page's guard does not protect
  the action — actions are callable directly.
- **Every action revalidates the tag the step-1 function declared.** Tag names are constants
  shared by both, not retyped strings.
- **No personal data inside a shared `'use cache'` scope.**
- **Do not invent a data or state layer the repo does not use** — that is a Phase 4 R&D
  decision, not something this generator resolves.

## Verify before reporting

`tsc --noEmit`, lint, tests, **`next build`** (it catches missing Suspense under
`cacheComponents`, missing `default.tsx` for parallel slots, and server-only import leaks
that a dev server tolerates), then load the route in a browser: loading state, error state
(force one), not-found, a mutation and its refresh, every breakpoint, console clean of
hydration warnings.

## Load alongside

`react-best-practices` (async and server rules), `zod-validation-expert`, `nextjs-ui-builder`
for step 5, and `fixing-metadata` for step 7 on public routes.

## References

| File | When |
| --- | --- |
| `development-process.md` | First — the mandatory workflow |
| `variants.md` | Second — version and caching mode decide the generated code |
| `routing-and-layouts.md` | Segment files, route groups, parallel/intercepting routes |
| `data-fetching-and-mutations.md` | DAL shape, action return shape, Route Handler vs action |
| `rendering-and-caching.md` | Steps 1, 6 and 8 — cache directives, tags, static params |
| `server-client-boundary.md` | Step 5 — island extraction and serialisable props |
| `project-structure.md` | Where each generated file lives and its name |
| `seo-and-metadata.md` | Step 7 |
| `auth-and-security.md` | Steps 1 and 6 — authorisation placement |
| `performance.md` | Suspense placement, the route's JS budget, hero image |
| `waterfalls-and-rendering.md` | Steps 1–3 — parallel reads, preload, no layout-level awaits |
