# Data fetching and mutations

How a Next.js app in this family reads data and changes it. The default is decided here:
**read in Server Components, write through Server Actions, and keep client-side fetching
for the narrow set of cases that actually need it.** Which data source a repo talks to (the
in-house Express API, a database directly, a CMS) is a detected fact — run the data-source
check in `variants.md` before applying anything below literally.

What gets cached, for how long, and how a write invalidates it belongs to
`rendering-and-caching.md`. Where a fetch is allowed to run (server vs client) belongs to
`server-client-boundary.md`. Who is allowed to call what belongs to `auth-and-security.md`.
This file covers the shape of the read path and the write path.

Shapes below are illustrative — copy the structure, take the names from the sibling file
you are actually working next to.

---

## The default read path: fetch in a Server Component

**A page's data is fetched on the server, in the Server Component that renders it, not in
a `useEffect` in a client component.** Server fetching ships no fetch code and no loading
state machine to the browser, runs next to the API instead of across the user's network,
and lets the page stream. A `useEffect` fetch adds a client round-trip after hydration —
the content the user came for arrives last.

```tsx
// app/(app)/orders/page.tsx — illustrative
import { getOrders } from '@/features/orders/server/queries';

export default async function OrdersPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const { page = '1' } = await searchParams; // async in v15+, sync access removed in v16
  const orders = await getOrders({ page: Number(page) });
  return <OrdersTable orders={orders} />;
}
```

> **Trap:** porting a CRA/Vite page into `app/` by adding `'use client'` to the top and
> keeping its `useEffect` + `useState` fetch. It compiles and it renders, but it is a SPA
> page inside a server-rendering framework: empty HTML, a spinner, a waterfall after
> hydration, and none of the streaming or caching the framework exists to provide. See
> `server-client-boundary.md` for where the client boundary should actually sit.

---

## The data access layer (DAL)

**Components never call `fetch` against the backend directly. They call a typed function
in a server-only data access layer.** One function per backend read, living under
`features/<feature>/server/` (see `project-structure.md`), doing exactly three things:
authenticate the caller, make the request, and map the response to the shape the UI needs.

In the MERN family the DAL usually calls the in-house Express API server-to-server,
forwarding the user's auth cookie. The Next server is a BFF here — it holds no session of
its own beyond what that cookie carries.

```ts
// features/orders/server/queries.ts — illustrative
import 'server-only';
import { cache } from 'react';
import { apiFetch } from '@/lib/server/api-client'; // forwards the incoming auth cookie
import { requireSession } from '@/lib/server/auth';

export const getOrders = cache(async ({ page }: { page: number }) => {
  await requireSession(); // authorization lives at the data, not in proxy.ts
  return apiFetch<OrderList>(`/v1/orders?page=${page}`);
});
```

Rules for the DAL:

- **`import 'server-only'` at the top of every DAL file.** A client component that imports
  it fails the build instead of silently shipping the API base URL and the request shape to
  the browser.
- **One shared API client (`lib/server/api-client.ts`)** owns the base URL, the timeout,
  forwarding the incoming auth cookie (read with `cookies()` from `next/headers`), JSON
  parsing, and the mapping of the backend's error envelope into a typed error. The
  backend's error contract is the backend folder's `api-limits-and-errors.md`; do not
  re-invent a second one per feature.
- **Wrap reads that several components in one request need in `React.cache`.** A layout,
  a page and `generateMetadata` that all need the same record should cost one request, not
  three. Request memoization rules are in `rendering-and-caching.md`.
- **Return the shape the UI needs, not the raw API payload.** A full user record passed to
  a client component is serialized into the HTML for anyone to read — see
  `server-client-boundary.md` on what crosses the boundary.
- **Authorize in the DAL function itself.** The auth check that matters is the one next to
  the data, every time, not a check in a layout or `proxy.ts` — `auth-and-security.md`
  owns this rule.

---

## Parallel, not sequential

**Two reads that don't depend on each other start together.** An `await` on one line
followed by an `await` on the next is a waterfall: total time is the sum, not the max.

```tsx
// sequential — waterfall
const user = await getUser(id);
const orders = await getOrders(id);

// parallel — both in flight at once
const [user, orders] = await Promise.all([getUser(id), getOrders(id)]);
```

Better still, when the two reads feed different parts of the page, **let each section
fetch its own data inside its own `<Suspense>` boundary**, so the fast section paints
without waiting for the slow one. Suspense placement and its effect on LCP is
`performance.md`'s territory.

> **Trap:** a layout that awaits a slow read before rendering `{children}`. Every page
> under that layout now waits for it, including pages that never use the result. Move the
> read into the component that needs it and wrap that component in `<Suspense>`.

When a dependent read is unavoidable (you need the user's org id before you can fetch the
org), start the independent work first and only await what blocks: the **preload
pattern** — call the cached DAL function early without awaiting, so the request is in
flight while the parent does other work.

```ts
export const preloadOrders = (id: string) => {
  void getOrders({ page: 1 }); // React.cache dedupes the later awaited call
};
```

All six waterfall shapes (layout-level awaits, client query chains and N + 1 among them), and
how to find them, are in `waterfalls-and-rendering.md`.

---

## Mutations: Server Actions by default

**A form or button that changes data calls a Server Action.** Not a Route Handler hit with
`fetch` from a client component, and not a direct call to the Express API from the browser
— unless the repo's detected variant is client-side calls to the backend (see
`variants.md`), in which case match it.

**Every Server Action is a public HTTP endpoint.** Anyone can call it with any arguments,
whether or not your UI exposes the button. So every action, without exception:

1. **Validates its input with zod** — the TypeScript type on the parameter is not a runtime
   check.
2. **Authenticates and authorizes** the caller — `auth-and-security.md`.
3. **Calls the backend / DAL**, never trusting client-supplied ids for ownership.
4. **Invalidates what it changed** — `updateTag` for read-your-own-writes, `revalidateTag(tag,
   'max')` or `revalidatePath` otherwise. The matrix is in `rendering-and-caching.md`.
5. **Returns a typed, serializable result** — never throws expected errors at the client.

```ts
// features/orders/server/actions.ts — illustrative
'use server';
import { z } from 'zod';
import { updateTag } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireSession } from '@/lib/server/auth';
import { apiFetch, ApiError } from '@/lib/server/api-client';

const CreateOrder = z.object({ productId: z.string().min(1), qty: z.coerce.number().int().positive() });

export type ActionResult = { ok: true } | { ok: false; fieldErrors?: Record<string, string[]>; message?: string };

export async function createOrder(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const session = await requireSession();
  const parsed = CreateOrder.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, fieldErrors: parsed.error.flatten().fieldErrors };

  let orderId: string;
  try {
    ({ id: orderId } = await apiFetch<{ id: string }>('/v1/orders', {
      method: 'POST', body: parsed.data,
    }));
  } catch (e) {
    if (e instanceof ApiError) return { ok: false, message: e.userMessage };
    throw e; // unexpected → error.tsx
  }

  updateTag(`user:${session.userId}:orders`); // tag convention: rendering-and-caching.md
  redirect(`/orders/${orderId}`); // outside try/catch — redirect() works by throwing
}
```

> **Trap:** calling `redirect()` or `notFound()` inside a `try` block. Both work by
> throwing a special error; a surrounding `catch` swallows it and the navigation silently
> never happens. Call them after the `try`/`catch`, or rethrow with `unstable_rethrow`
> from `next/navigation` at the top of the `catch`.

### Wiring the action to the form

Use React 19's `useActionState` for pending state and returned errors, and keep the form
itself working before hydration — a `<form action={formAction}>` submits even if the JS
bundle has not loaded yet.

```tsx
'use client';
import { useActionState } from 'react';
import { createOrder, type ActionResult } from '../server/actions';

export function CreateOrderForm() {
  const [state, formAction, pending] = useActionState<ActionResult, FormData>(createOrder, { ok: true });
  return (
    <form action={formAction}>
      {/* fields; render state.fieldErrors next to each */}
      <button type="submit" disabled={pending}>{pending ? 'Saving…' : 'Save'}</button>
    </form>
  );
}
```

- **Optimistic UI:** `useOptimistic` for actions where the outcome is near-certain and the
  latency is felt — a toggle, a like, a reorder. Not for anything involving money or a
  value the server may reject; a rolled-back optimistic payment confuses more than a
  spinner does.
- **Field copy and placeholder rules** are the React folder's `forms-and-copy.md` — they
  apply unchanged.
- **Validation parity:** the same zod schema validates on the client (if the form
  validates early) and in the action. One schema, imported twice — never two hand-written
  copies. The duplicated-validator anti-pattern is in the React folder's
  `design-patterns.md`.

---

## Route Handlers (`route.ts`) — when, and only when

Server Actions cover forms and in-app mutations. **Reach for a Route Handler only when
something other than this app's own UI is the caller:**

| Use a Route Handler for | Not for |
| --- | --- |
| Webhooks from a third party (payment, CMS publish) | A form submit from this app |
| A public or partner JSON API | Reading data for a Server Component (call the DAL directly) |
| File downloads/streams that need custom headers | Proxying every backend call "just in case" |
| OAuth callbacks, `sitemap`-like generated responses | Anything a Server Action already does |

> **Trap:** a Server Component that `fetch`es its own app's `/api/...` Route Handler. That is
> an HTTP round-trip from the server to itself, it does not work at build time, and it adds
> a second place to forget an auth check. Import and call the DAL function instead.

Route Handlers are not protected by the framework's Server Action origin checks — CSRF,
CORS and webhook signature verification are `auth-and-security.md`'s territory.

---

## Client-side fetching — the narrow exceptions

**Client fetching is justified only when the data must change while the user is on the
page without a navigation or a mutation.** Polling a job status, infinite scroll, a
typeahead hitting a search endpoint per keystroke, a dashboard that refreshes on an
interval. For those, use TanStack Query (if the repo has it — detect it in `variants.md`),
seeded from the server render so the first paint is not empty. The hydration pattern and
the per-request `QueryClient` rule are in `state-management.md`.

Not justified: "the page needs data" (fetch it on the server), "it needs to refresh after a
save" (the Server Action invalidates it), "we want a loading spinner" (`loading.tsx` or a
`<Suspense>` fallback gives you one).

Real-time push (sockets) follows the backend folder's `realtime.md` contract; the socket
client is necessarily a client component, mounted as low in the tree as possible.

---

## Errors on the read path

- **Expected "absent" → `notFound()`** from `next/navigation`, rendered by the nearest
  `not-found.tsx`.
- **Unexpected failure → throw**, caught by the nearest `error.tsx` boundary
  (`routing-and-layouts.md`). Do not catch and render an empty list — an empty list that
  is really an outage is a bug report that reads "my orders disappeared".
- **Auth failure (401 from the backend) → redirect to sign-in** from the shared API
  client, keyed on the backend's structured error code — never on message text (the React
  folder's `design-patterns.md` names that trap).

---

## Checklist

- [ ] Page data is fetched in a Server Component through a `server-only` DAL function —
      no `useEffect` fetch for data that exists at request time.
- [ ] Every DAL function authorizes the caller itself and returns a UI-shaped DTO, not the
      raw backend payload.
- [ ] Independent reads run in parallel (`Promise.all` or sibling `<Suspense>` sections);
      no layout awaits data its children don't need.
- [ ] Reads shared by layout, page and `generateMetadata` are wrapped in `React.cache`.
- [ ] Every Server Action validates with zod, authenticates, authorizes, invalidates, and
      returns a typed result.
- [ ] `redirect()` / `notFound()` are never swallowed by a `try`/`catch`.
- [ ] Forms use `<form action>` + `useActionState` and still submit before hydration.
- [ ] Route Handlers exist only for external callers; no Server Component fetches its own
      `/api` route.
- [ ] Client-side fetching is limited to polling / infinite scroll / typeahead, and is
      seeded from the server render.
- [ ] Unexpected failures throw to `error.tsx`; expected absence uses `notFound()`.
