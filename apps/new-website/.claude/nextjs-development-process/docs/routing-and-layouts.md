# Routing and layouts

How the App Router's file conventions are used here, and the traps each one carries. The
router variant (App Router, Pages Router, or a mix mid-migration) is detected in
`variants.md` — this file assumes `app/`. **In a Pages Router repo, maintain the existing
pages, but build every new route in `app/`**; do not add a new file under `pages/` unless
the repo has explicitly frozen its migration.

Where the folders that are *not* routes live (features, components, server code) is
`project-structure.md`. What makes a route static or dynamic is `rendering-and-caching.md`.

---

## The special files, and what each one is for

| File | Purpose | Server or client |
| --- | --- | --- |
| `page.tsx` | The route's UI; makes the segment publicly reachable | Server by default |
| `layout.tsx` | Shared UI that **persists** across navigation between its children | Server by default |
| `template.tsx` | Like a layout, but **remounts** on every navigation | Server by default |
| `loading.tsx` | Instant `<Suspense>` fallback for the segment | Server by default |
| `error.tsx` | Error boundary for the segment and its children | **Must be `'use client'`** |
| `global-error.tsx` | Error boundary for the root layout itself; renders its own `<html>`/`<body>` | **Must be `'use client'`** |
| `not-found.tsx` | UI for `notFound()` and unmatched URLs | Server by default |
| `default.tsx` | Fallback for a parallel-route slot that has no match | Server by default |
| `route.ts` | HTTP handler — cannot coexist with `page.tsx` in the same segment | Server only |

**A folder without `page.tsx` or `route.ts` is not a route.** It can hold colocated
components safely, but prefer private `_folders` for that — `project-structure.md`.

> **Trap:** putting per-page logic in a layout and expecting it to re-run. A layout does
> **not** re-render when the user navigates between its children — that is the point of a
> layout. A layout that reads `searchParams`-dependent data, resets a form, or logs a page
> view will appear to work on first load and then silently go stale. Use the page, or a
> `template.tsx` if every child genuinely needs the remount.

> **Trap:** layouts do not receive `searchParams`. If a layout needs the query string, that
> logic belongs in the page or in a client component reading `useSearchParams()` under a
> `<Suspense>` boundary.

---

## Async `params` and `searchParams`

In v15+ `params` and `searchParams` are Promises; v16 removed synchronous access entirely.
Type them as Promises and await them where they are used.

```tsx
// app/(app)/orders/[orderId]/page.tsx — illustrative
export default async function OrderPage({
  params,
}: {
  params: Promise<{ orderId: string }>;
}) {
  const { orderId } = await params;
  const order = await getOrder(orderId);
  if (!order) notFound();
  return <OrderDetail order={order} />;
}
```

- **Never trust a segment value.** `orderId` came from the URL; the DAL authorizes access
  to it (`auth-and-security.md`). A route that renders whatever id it is handed is an IDOR.
- **Awaiting `searchParams` makes the route dynamic.** Read it in the page component that
  needs it, as low as possible, not in a shared helper called from the layout —
  `rendering-and-caching.md` explains what that costs.
- **In a client component**, read with `useParams()` / `useSearchParams()`. A component
  calling `useSearchParams()` must sit under a `<Suspense>` boundary or it de-opts the
  surrounding tree to client rendering.

---

## Segments: dynamic, catch-all, groups

| Shape | Folder | Use |
| --- | --- | --- |
| Dynamic | `[slug]` | One record per URL |
| Catch-all | `[...slug]` | CMS-driven paths of arbitrary depth (the block-registry route from the React folder's `frontend-conventions.md`) |
| Optional catch-all | `[[...slug]]` | Same, but also matches the parent path |
| Route group | `(marketing)`, `(app)`, `(auth)` | Organize without affecting the URL; give each group its own layout |
| Private folder | `_components` | Excluded from routing entirely |

**Use route groups to separate shells, not to decorate the tree.** The standard split:
`(marketing)` — public, static, SEO-facing; `(auth)` — sign-in / sign-up shell;
`(app)` — authenticated application shell. Each has its own `layout.tsx`, which keeps the
authenticated shell's client providers out of the marketing bundle — a direct
`performance.md` win.

> **Trap:** two root layouts (a `layout.tsx` with `<html>` in two different groups) mean
> navigating between groups is a **full page load**. That is sometimes intended (a
> completely different shell), but do it on purpose, not by accident.

**`generateStaticParams`** for any dynamic segment whose values are known at build time
(product slugs, docs pages). Rules for what to prerender and how unknown params behave are
in `rendering-and-caching.md`.

---

## Parallel and intercepting routes

**Parallel routes** (`@slot` folders) render multiple independent sections in one layout —
a dashboard with independently loading panels, a modal slot alongside the page.

- **Every slot needs a `default.tsx`** (v16: the build errors without one). Without it, a
  hard navigation to a sub-URL has no fallback for the slot. Return `null` unless the slot
  needs content.
- Each slot gets its own `loading.tsx` / `error.tsx`, so one failing panel does not take
  down the page.

**Intercepting routes** (`(.)photo/[id]`, `(..)`, `(...)`) show a route in a modal on
client-side navigation while keeping a real, shareable full page for direct visits and
refreshes. Combine with a `@modal` slot.

> **Trap:** building a modal as client state only (`useState(open)`) for something users
> share or refresh — a product quick-view, an item detail. The URL does not change, so the
> back button closes nothing and a shared link opens the wrong page. If the modal shows a
> resource, it gets a URL: intercepting route + `@modal` slot.

Do not reach for parallel/intercepting routes for anything simpler. A plain dialog for a
confirm step is client state; it does not need routing machinery.

---

## `proxy.ts` (formerly `middleware.ts`)

v16 renamed `middleware.ts` to `proxy.ts` (export `proxy`, Node.js runtime). In a v15 repo
the file is still `middleware.ts` — detect it, do not rename it as a drive-by; the
rename is an upgrade task with its own codemod (`deployment-and-config.md`).

**Use it for request-level rewrites only:**

- Redirects and rewrites that depend on the request (legacy URLs, locale prefix).
- Setting headers — including a per-request CSP nonce (`auth-and-security.md`).
- A cheap, optimistic "has a session cookie at all?" redirect to sign-in, purely as UX.

**It is never the auth boundary.** It does not run for every way data can be reached,
it has been bypassed before (CVE-2025-29927), and a check there says nothing about whether
*this* user may see *this* record. The authorization that matters is in the DAL and in
every Server Action — `auth-and-security.md`.

> **Trap:** a `matcher` that forgets static assets, so the proxy runs (and does a session
> lookup) on every `_next/static` chunk and image. Exclude `_next/static`, `_next/image`,
> `favicon.ico` and public files explicitly, and never make a network call from the proxy on
> the hot path.

---

## Navigation

| Need | Use |
| --- | --- |
| Link between routes | `<Link href>` from `next/link` — never a bare `<a>` for internal routes |
| Navigate after an event in a client component | `useRouter().push()` |
| Navigate after a mutation | `redirect()` inside the Server Action |
| Re-fetch server data for the current route | `refresh()` from `next/cache` in a Server Action, or `router.refresh()` client-side |
| Missing record | `notFound()` |
| Search/filter forms that update the URL | `next/form`'s `<Form>` (prefetches, client-side nav) or a client component writing `searchParams` (`state-management.md`) |

- **`<Link>` prefetches** routes in the viewport in production. That is usually what you
  want; large link grids (a footer with 80 links, an infinite list) can turn it into
  hundreds of requests — `performance.md` covers when to set `prefetch={false}`.
- **`redirect()` throws.** Never inside a `try` block — see `data-fetching-and-mutations.md`.
- **Do not use `window.location` for internal navigation.** It throws away the client cache,
  the layouts' state, and every prefetched segment.

---

## Loading and error UX per segment

- **Give every segment that fetches a `loading.tsx` or an explicit `<Suspense>`**, with a
  skeleton that matches the final layout's dimensions — a mismatched skeleton is a CLS
  regression (`ui-and-styling.md`, `performance.md`).
- **`loading.tsx` wraps the whole page.** If only one section is slow, put `<Suspense>`
  around that section instead, so the rest of the page paints.
- **`error.tsx` is a client component** that receives `error` and `reset`. Show a
  recoverable message and a retry; log the error to the monitoring client. **Never render
  `error.message` to users** — in production it is replaced by a digest for server
  errors, and in client errors it can contain internals.
- Provide a root `not-found.tsx` and a `global-error.tsx`; a missing `global-error.tsx`
  means a root-layout failure shows the framework default.

---

## Checklist

- [ ] New routes are in `app/`, in the right route group (`(marketing)` / `(auth)` /
      `(app)`), with that group's layout.
- [ ] No per-navigation logic lives in a layout; layouts don't depend on `searchParams`.
- [ ] `params` / `searchParams` typed as Promises and awaited where used; segment values
      authorized in the DAL, not trusted.
- [ ] `useSearchParams()` users sit under `<Suspense>`.
- [ ] Every parallel-route slot has a `default.tsx`.
- [ ] Resource-showing modals have a URL (intercepting route), not only client state.
- [ ] `proxy.ts` / `middleware.ts` does redirects/headers only, excludes static assets in
      its `matcher`, and is not relied on for authorization.
- [ ] Internal navigation uses `<Link>`, `router.push`, or `redirect()` — never
      `window.location`.
- [ ] Every fetching segment has a layout-matching loading state; `error.tsx`,
      `not-found.tsx` and `global-error.tsx` exist and never print raw error messages.
