# State management

Where a piece of state lives in a Next.js app, and why the answer is usually "not in a
client store." In a SPA most state is client state because the client is the only place
anything runs. In the App Router, most of what a SPA kept in Redux — the current user, the
list on screen, the record being edited — is **server data**, already rendered into the
page, and copying it into a client store creates a second truth that goes stale.

Which state libraries a repo already has is detected in `variants.md`. Store-ownership
principles from the React folder's `state-management.md` (only cross-route state is
global, a mirror is never the source of truth, superseded requests must not win races)
still apply; this file covers what changes when a server renders the page.

---

## The state ladder — climb only as far as you must

| Rung | Holds | Lives in |
| --- | --- | --- |
| 1. Server data | Anything that exists at request time: records, lists, the session user, permissions | Server Components via the DAL (`data-fetching-and-mutations.md`) |
| 2. URL state | Anything a user would expect to survive a refresh or a shared link: filters, sort, tab, page, search query, selected item | `searchParams` / route segments |
| 3. Local UI state | Ephemeral, single-component: open/closed, hover, draft input before submit | `useState` / `useReducer` in the client component |
| 4. Shared client state | Ephemeral, needed by distant client components in the same tree: a multi-step wizard's draft, a cart before checkout, a client-only preference | React context, or Zustand behind a provider |
| 5. Client server-cache | Server data that must refresh **while the user stays on the page** | TanStack Query, seeded from the server render |

**Start at rung 1 and justify every step down.** Most features never leave rungs 1–3.

> **Trap:** fetching the signed-in user in the root layout and pushing it into a Zustand or
> Redux store "so client components can read it." The store is now a copy of server data
> with no invalidation: change the user's name in a Server Action, and the server-rendered
> header updates while the store-fed avatar menu does not. Pass the fields a client
> component needs as props from the nearest Server Component, or read them in a server
> component and render the client island beneath it — `server-client-boundary.md`.

---

## Rung 1: server data is not client state

- After a mutation, **the Server Action invalidates** (`updateTag` / `revalidateTag` /
  `revalidatePath`) and the framework re-renders the affected server components. You do not
  write the new value into client state by hand.
- If a client component shows server data that a mutation just changed and it does not
  update, the fix is in the invalidation (`rendering-and-caching.md`), not a
  `setState` patch on the client — a patch hides the stale cache, it does not fix it.
- **`useOptimistic`** is the sanctioned way to show the expected result before the server
  confirms — it is temporary state reconciled by the re-render, not a client copy.

---

## Rung 2: URL state

**If a user would be annoyed to lose it on refresh, or would want to send it to a
colleague, it belongs in the URL.** Filters, sort order, the active tab, pagination,
search queries, the selected row in a master-detail view.

- **Read it on the server** from the page's `searchParams` and fetch accordingly. The
  filtered list is server-rendered; no client fetching needed.
- **Write it from the client** with a small client component — `next/form`'s `<Form>`
  for search-style forms, or `useRouter().replace()` with `URLSearchParams` for controls.
  If the repo has `nuqs`, use it: typed parsers, batching, and shallow updates are
  exactly this problem.
- **Debounce text input** before writing it to the URL; every write is a navigation that
  re-renders the server tree.
- **Validate and default URL state on the server** with zod — a `searchParams` value is
  user input. `?page=-1&sort=__proto__` must fall back to defaults, not crash.

```tsx
// illustrative — server reads, client writes
// page.tsx (server)
const { status = 'all', page = '1' } = await searchParams;
const orders = await getOrders(OrderFilters.parse({ status, page }));
return (
  <>
    <OrderStatusFilter />          {/* 'use client' — writes ?status= */}
    <OrdersTable orders={orders} />{/* server component */}
  </>
);
```

> **Trap:** mirroring a URL param into `useState` on mount and then updating only the
> state. The URL and the screen now disagree: refresh shows different results from what
> the user was looking at, and the back button does nothing visible. The URL is the state;
> read from it, write to it, keep no copy.

Reading `searchParams` makes the route dynamic — read it in the page that needs it, and
see `rendering-and-caching.md` for the cost.

---

## Rung 3: local UI state

Same rules as any React app: `useState` in the lowest client component that needs it.
Keep that component a **leaf** — a whole page does not become a client component because
one dropdown needs `open` state (`server-client-boundary.md`).

---

## Rung 4: shared client state — and the server-side singleton trap

When distant client components genuinely share ephemeral state, use React context for
small, rarely-changing values, and Zustand when updates are frequent or selectors matter.
**No Redux in new code**; in a repo that already uses Redux Toolkit, follow the React
folder's `state-management.md` and keep it to cross-route client state only.

**On the server, a module-level store is shared by every request.** Client components are
also rendered on the server during SSR. A Zustand store created at module scope
(`export const useCart = create(...)`) is one object in the Node process: during SSR, user
A's request can write into it and user B's render can read it.

> **The failure this prevents:** a store created at module scope gets populated during
> server rendering — from initial props, a cookie, a default — and the next request's
> server render picks up the previous user's values. On a single developer machine with
> one user this never shows; under concurrent production traffic one customer's cart
> count or name flashes into another customer's HTML.

**Create the store per request, behind a provider:**

```tsx
// stores/cart-store-provider.tsx — illustrative
'use client';
import { createContext, useContext, useRef, type ReactNode } from 'react';
import { createStore, useStore } from 'zustand';

type CartState = { items: CartItem[]; add: (i: CartItem) => void };
const createCartStore = (init: CartItem[]) =>
  createStore<CartState>()((set) => ({
    items: init,
    add: (i) => set((s) => ({ items: [...s.items, i] })),
  }));

const CartStoreContext = createContext<ReturnType<typeof createCartStore> | null>(null);

export function CartStoreProvider({ initial, children }: { initial: CartItem[]; children: ReactNode }) {
  const storeRef = useRef<ReturnType<typeof createCartStore>>(null);
  if (!storeRef.current) storeRef.current = createCartStore(initial);
  return <CartStoreContext.Provider value={storeRef.current}>{children}</CartStoreContext.Provider>;
}

export function useCartStore<T>(selector: (s: CartState) => T) {
  const store = useContext(CartStoreContext);
  if (!store) throw new Error('useCartStore must be used inside CartStoreProvider');
  return useStore(store, selector);
}
```

- **Mount the provider as low as possible** — around the feature that needs it, not in the
  root layout. A provider in the root layout is fine for the server (it only renders
  `children`), but every consumer re-renders on every update.
- **Always read through a selector** (`useCartStore((s) => s.items.length)`), never the whole
  state — a whole-state subscription re-renders on every change, an INP cost
  (`performance.md`).
- **Persisted client state** (`localStorage`) is read **after** hydration. Reading it during
  render produces a server/client mismatch — the hydration rules are in
  `server-client-boundary.md`. Never persist tokens or PII there
  (`auth-and-security.md`).

---

## Rung 5: TanStack Query in the App Router

Only for data that must refresh without a navigation — polling, infinite scroll,
typeahead (`data-fetching-and-mutations.md` lists the cases). When used:

- **One `QueryClient` per request on the server, one per browser session on the client.**
  The same module-singleton leak applies: a `QueryClient` at module scope on the server
  shares its cache across users. Use a `getQueryClient()` that returns a new client when
  `typeof window === 'undefined'` and a memoized one in the browser, created inside the
  provider.
- **Seed from the server**: prefetch in the Server Component, pass the dehydrated cache
  through `<HydrationBoundary>`, so the first paint has data and the client does not
  refetch immediately. Set a non-zero `staleTime` (e.g. 60 s) or the client refetches on
  mount and doubles the request.
- **Mutations still go through Server Actions** where possible; invalidate the matching
  query key on success in addition to the server-side tag.

---

## Forms

Form state belongs to the form. `useActionState` holds the submit result and pending flag;
uncontrolled inputs with `name` attributes carry the values into `FormData`. Reach for
`react-hook-form` only when the repo already uses it, or for genuinely complex client
behaviour (field arrays, cross-field live validation) — and even then submit to a Server
Action with the same zod schema. The pattern is in `data-fetching-and-mutations.md`.

---

## Checklist

- [ ] Every new piece of state is placed on the lowest rung of the ladder that works, and
      any step past rung 3 has a stated reason.
- [ ] No server data (user, records, permissions) is copied into a client store.
- [ ] Filters, sort, tab, pagination and search live in the URL, validated on the server,
      with no `useState` mirror.
- [ ] No client store or `QueryClient` is created at module scope; stores are per-request
      behind a provider mounted near its consumers.
- [ ] Store consumers subscribe through selectors.
- [ ] Persisted client state is read after hydration and holds no tokens or PII.
- [ ] TanStack Query is used only for live-updating data, seeded via `HydrationBoundary`
      with a non-zero `staleTime`.
- [ ] No new Redux; existing Redux kept to cross-route client state.
