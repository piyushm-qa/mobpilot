# The server/client boundary

The most important structural decision in an App Router app is where each piece of code
runs. Get it right and most performance work is already done: Server Components ship no
JavaScript, fetch next to the data, and keep secrets on the server. Get it wrong and the
route ships a megabyte of JavaScript, leaks a secret, or hydrates into a mismatch. This
document owns that decision. `performance.md` owns how to measure its cost, and
`auth-and-security.md` owns what a Server Action must check.

---

## The model in six sentences

1. Every component in `app/` is a **Server Component** unless its module (or a module that
   imports it) is marked `'use client'`.
2. A Server Component runs **only on the server**. Its code, its imports and its
   dependencies never reach the browser. Only its rendered output does (the RSC payload).
3. `'use client'` marks a **boundary**, not a component. The marked module **and everything
   it imports** become part of the client bundle.
4. A Client Component still **renders on the server first** (SSR) and then **hydrates** in
   the browser. "Client" means "also runs in the browser", not "only runs in the browser".
5. Anything crossing from server to client as props **must be serializable** by React.
6. `'use server'` marks **Server Functions** (Server Actions). The client can call them
   over HTTP, which makes each one a public endpoint.

---

## Server by default; client only for what needs the browser

A component needs `'use client'` only if it uses at least one of these:

| Needs the client | Examples |
| --- | --- |
| State or lifecycle | `useState`, `useReducer`, `useEffect`, `useLayoutEffect`, `useOptimistic`, `useActionState`* |
| Event handlers | `onClick`, `onChange`, `onSubmit` with a client function |
| Browser APIs | `window`, `document`, `localStorage`, `IntersectionObserver`, `matchMedia` |
| Context | `useContext`, or rendering a context provider |
| Client-only libraries | charts, maps, rich-text editors, animation libraries that use the above |
| Router hooks | `useRouter`, `usePathname`, `useSearchParams` |

\* A `<form action={serverAction}>` works from a Server Component with no client JS at all.
You only need a client component when you want pending state or the returned result.

**Everything else stays on the server**, including layout, data display, formatting,
markdown rendering, syntax highlighting, date formatting, and permission-based branching.
Heavy pure-render libraries are *cheaper* on the server, because their code never ships.

**Reach for the platform before `'use client'`.** Some interactivity needs no JavaScript,
so the component can stay on the server:

| Need | No-JS option |
| --- | --- |
| Show/hide a section: an FAQ, a disclosure, an accordion of static content | `<details>` / `<summary>` |
| Submit a mutation | `<form action={serverAction}>` |
| Play media | `<video controls>`, `<audio controls>` |
| Reveal on hover or focus | CSS `:hover`, `:focus-within`, Tailwind `group-hover:` |
| Navigate | `<Link>`. It is already a Client Component; you don't add a boundary |

Use a Client Component when the behaviour needs state that changes over time: a controlled
input, a live filter, a drag handle, pending or optimistic feedback.

> **Trap:** adding `'use client'` to silence an error. "useState only works in Client
> Components" means *extract the stateful part*, not "mark the page". Every `'use client'`
> on a page, layout or large section converts that whole subtree and its imports into client
> JavaScript. It also forces every data fetch below it into the browser.

---

## The leaf rule: push `'use client'` down

Put the boundary on the **smallest interactive leaf**. The page stays a Server Component
and renders a small client island:

```tsx
// app/products/[id]/page.tsx — Server Component (no directive)
import { getProduct } from '@/lib/server/products';
import { AddToCartButton } from './_components/add-to-cart-button';

export default async function ProductPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const product = await getProduct(id);
  return (
    <article>
      <h1>{product.name}</h1>
      <p>{product.description}</p>                       {/* zero client JS */}
      <AddToCartButton productId={product.id} />         {/* the only island */}
    </article>
  );
}
```

```tsx
// app/products/[id]/_components/add-to-cart-button.tsx
'use client';
// Client: needs pending state and a click handler.
import { useTransition } from 'react';
import { addToCart } from '@/app/actions/cart';

export function AddToCartButton({ productId }: { productId: string }) {
  const [pending, start] = useTransition();
  return (
    <button disabled={pending} onClick={() => start(() => addToCart(productId))}>
      {pending ? 'Adding…' : 'Add to cart'}
    </button>
  );
}
```

If you need a comment, write it at the top of every client module and say *why* it is one.
The next reader should be able to tell whether the reason still holds.

---

## Interleaving: Server Components inside Client Components

A Client Component **can't import** a Server Component. Importing it turns it into
client code. It **can render one passed in as `children` or another prop**, because the
server has already rendered it:

```tsx
// _components/collapsible.tsx
'use client';
import { useState, type ReactNode } from 'react';

export function Collapsible({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <section>
      <button aria-expanded={open} onClick={() => setOpen(!open)}>{title}</button>
      {open && children}
    </section>
  );
}

// page.tsx (server)
<Collapsible title="Specifications">
  <SpecTable productId={id} />   {/* Server Component: fetched and rendered on the server */}
</Collapsible>
```

Use this pattern for every interactive *wrapper*: modals, tabs, accordions, drawers,
carousels and theme shells. The wrapper is client code. The content stays server-rendered.
If a disclosure needs nothing beyond open/closed (no animation, no "only one open" group, no
tracking), a `<details>` element in the Server Component is cheaper still.

---

## Third-party and compound components

**A library component without `'use client'` needs a wrapper, not a client page.** Many
packages use hooks but don't ship the directive. Importing one into a Server Component fails
with "useState only works in Client Components". The fix is a one-line client module that
re-exports it. The page stays on the server:

```tsx
// components/client/carousel.tsx
'use client';
// Client: acme-carousel uses state but ships no 'use client' directive.
export { Carousel } from 'acme-carousel';
```

Keep these wrappers in one place (`components/client/`, or wherever the repo already keeps
them) so the next person finds the existing wrapper instead of marking another page.

**Compound components break across the boundary.** Static properties such as `Menu.Item` or
`Tabs.Panel` on a client component are `undefined` when a Server Component uses them, because
the server holds a client reference, not the function. React throws "Element type is
invalid". Export each part by name (`MenuItem`, `TabsPanel`), as shadcn/ui already does, or
use the compound API only from inside another Client Component.

**Name function props `action` or `…Action`.** Only Server Functions can cross the boundary as
props. The Next.js TypeScript plugin accepts a client prop typed as a function when its name
is `action` or ends in `Action`, and flags every other function prop. The naming convention
keeps that check meaningful.

---

## Providers: wrap, don't convert

Context needs a client provider. Put all of them in one client module and render it in the
root layout around `children`:

```tsx
// app/providers.tsx
'use client';
import { ThemeProvider } from 'next-themes';
export function Providers({ children }: { children: React.ReactNode }) {
  return <ThemeProvider attribute="class" disableTransitionOnChange>{children}</ThemeProvider>;
}
// app/layout.tsx (server) renders <Providers>{children}</Providers>
```

Wrapping doesn't make `children` client components, because they arrive as a rendered
slot. Two rules:

- **Render providers as deep as their consumers allow.** A provider only one route group
  needs belongs in that group's layout, not the root.
- **Never `'use client'` the root layout** to make providers work. That turns the whole app
  into a client-rendered app.

---

## What may cross the boundary

Props from a Server Component to a Client Component are serialized into the RSC payload,
which is shipped to the browser and **visible to anyone who views source**.

| Allowed | Not allowed |
| --- | --- |
| string, number, bigint, boolean, null, undefined | Functions (except Server Functions) |
| Plain objects and arrays of the above | Class instances: Mongoose documents, ORM models, `Decimal`, custom classes |
| `Date`, `Map`, `Set`, typed arrays | Symbols (except `Symbol.for`) |
| JSX elements (server-rendered) | Event objects, DOM nodes |
| Promises (unwrap on the client with `use()`) | Anything with a secret in it |
| Server Functions (`'use server'`) | |

**Pass the minimum, as a DTO.** Map database or API records to exactly the fields the
island renders, on the server:

```ts
// lib/server/dto.ts
import 'server-only';
export function toUserCard(u: UserRecord) {
  return { id: String(u._id), name: u.name, avatarUrl: u.avatarUrl };   // not the record
}
```

> **The failure this prevents:** passing the whole user record (password hash, email,
> internal flags, `stripeCustomerId`) to a client avatar component because it "only reads
> `name`". The component renders the name. The serialized payload in the page source
> contains everything else. Each extra field is also payload weight on every navigation.

---

## Keeping server code out of the client: `server-only` and env vars

- **`import 'server-only'`** at the top of every module that touches secrets, the database,
  the backend's internal URL, or session verification. If a client module ever imports it,
  even transitively, the build fails. Without it, the module silently bundles.
- **`import 'client-only'`** for modules that touch `window` at import time.
- **Env vars:** only `NEXT_PUBLIC_*` variables reach the browser, and they are **inlined
  at build time**. That means changing one requires a rebuild, and anything named
  `NEXT_PUBLIC_*` is public forever once it ships. Everything else is `undefined` in client
  code. Read server env vars only in `server-only` modules. See `deployment-and-config.md`
  for build-time versus runtime env.

> **Trap:** "fixing" a client component that reads `process.env.API_SECRET` (undefined in
> the browser) by renaming it `NEXT_PUBLIC_API_SECRET`. The error goes away and the secret
> ships in the JavaScript bundle to every visitor. The fix is to move the call to the
> server: a Server Component, Server Action or Route Handler.

---

## Server Functions (`'use server'`)

- Define them in a dedicated `'use server'` module (for example `app/actions/*.ts` or a
  feature's `actions.ts`), not inline in client files.
- **Every exported function in a `'use server'` file is a callable endpoint**, whether or
  not any UI uses it. Don't export helpers from these files.
- Arguments arrive from the network. **Validate them with zod, then authenticate and
  authorize inside the function.** That is owned by `auth-and-security.md` and
  `data-fetching-and-mutations.md`.
- Inline Server Actions defined inside a Server Component close over variables. Next.js
  encrypts those closed-over values, but treat them as visible and don't close over
  secrets.
- Use Server Actions for **mutations**. Reading data in a client component through a
  Server Action serializes requests and bypasses caching. Fetch on the server and pass the
  data down instead, or use a Route Handler if the client genuinely has to poll.

---

## Streaming data into client islands

A Server Component can start a fetch and pass the **promise** to a client component, which
unwraps it with `use()` inside `<Suspense>`. The shell streams immediately, and the island
fills in when the data resolves:

```tsx
// page.tsx (server)
const reviewsPromise = getReviews(id);           // not awaited
return (
  <Suspense fallback={<ReviewsSkeleton />}>
    <Reviews reviewsPromise={reviewsPromise} />  {/* 'use client' — calls use(reviewsPromise) */}
  </Suspense>
);
```

Prefer this over a client-side `useEffect` fetch. The request starts on the server at the
same moment as everything else, rather than after hydration.

---

## Hydration: server and first client render must match

A Client Component's first browser render must produce the same HTML the server produced.
These break that:

| Cause | Fix |
| --- | --- |
| `Date.now()`, `new Date()`, `Math.random()`, `crypto.randomUUID()` in render | Compute on the server and pass as a prop, or set it in `useEffect`. Use `useId()` for ids |
| `typeof window !== 'undefined'` branches in render | Render the same thing on both, then update in `useEffect`; or `next/dynamic` with `ssr: false` **from a client module** |
| Locale/timezone formatting (`toLocaleString`) | Format on the server with an explicit locale and timezone |
| Reading `localStorage` / `matchMedia` in render | Read in `useEffect`, or use CSS (media queries, `next-themes` class strategy) |
| Invalid HTML nesting (`<div>` in `<p>`, `<a>` in `<a>`, `<form>` in `<form>`) | Fix the markup |
| Browser extensions mutating the DOM | Not your bug. Confirm in a clean profile before chasing it |

`suppressHydrationWarning` is for one element whose text legitimately differs (a
timestamp, the `<html>` element under `next-themes`). It is not a fix for a mismatch you
don't understand.

`next/dynamic(() => import(...), { ssr: false })` is allowed **only inside a Client
Component**. It is the right tool for a browser-only widget (a map or a canvas editor) and
the wrong tool for a mismatch you could fix.

---

## Splitting a component into chunks

Split a component along three lines, in this order. Each answers a different question. A
component that ignores one of them either ships too much JavaScript or waits too long.

| Line | Question | Result |
| --- | --- | --- |
| Runtime | Does this part need the browser? | Server Component, or a client leaf / client wrapper |
| Data | Does this part wait on its own data? | Its own async Server Component inside its own `<Suspense>` |
| Load time | Is this client part heavy and not needed at first paint? | Loaded with `next/dynamic` behind a placeholder of the same size |

### The procedure

Use it for new UI, and for any existing component with `'use client'` at the top.

1. **List what needs the browser:** every `useState`, `useEffect`, event handler, browser API,
   context read and client-only library. Mark the JSX each one controls.
2. **Everything unmarked is server:** headings, layout, formatted data, static lists, icons,
   permission branches.
3. **Extract each marked piece into its own client file.** Take the smallest component that
   owns the state together with the JSX that state changes. Give it a one-line comment saying
   why it is client.
4. **Wrappers take content as `children` or slot props.** If the client piece surrounds
   data-heavy markup (modal, tabs, drawer), that markup stays a Server Component passed in.
5. **Remove `'use client'` from the parent.** It becomes `async` if it needs data, reads
   through the DAL, and passes each island a minimal DTO (see "What may cross the boundary").
6. **Give each independently slow data source its own async component and `<Suspense>`.**
   Two sections fed by different calls are two components, so the fast one paints first
   (`waterfalls-and-rendering.md`).
7. **Defer heavy client widgets below the fold** (charts, editors, maps) with `next/dynamic`
   and a placeholder sized like the result. Never defer anything in the LCP path.
8. **Verify:** `next build`, the route's client JS before and after (`performance.md`), a
   console free of hydration warnings, and the interaction still working.

### Worked example

Before: one client file does everything.

```
'use client'  OrdersPage
├─ useEffect → fetch('/api/orders')         client waterfall after hydration
├─ useState(status) + <StatusFilter>        interactive
├─ <OrdersTable rows>                       static markup, 300 lines
└─ <RevenueChart>                           heavy chart library, below the fold
```

After: a server tree with two small islands.

```
OrdersPage (server; passes the searchParams promise down, never awaits it at the top)
├─ <StatusFilter />                         'use client' — writes ?status= to the URL
├─ <Suspense fallback={<OrdersTableSkeleton />}>
│    └─ <OrdersTable searchParams={…} />    server — awaits status, then getOrders(status)
└─ <Suspense fallback={<RevenueSkeleton />}>
     └─ <RevenueSection />                  server — awaits getRevenue()
          └─ <RevenueChart data={dto} />    'use client', loaded with next/dynamic
```

The table and its formatting ship no JavaScript. Both data calls start on the server in
parallel. The chart library loads only when its section renders.

### When to split: review triggers

These are prompts to stop and look, not hard limits. A repo's own lint rule wins.

| Signal | Action |
| --- | --- |
| A `page.tsx` or `layout.tsx` over ~80 lines, or doing more than "await params, call the DAL, compose" | Move sections into `features/<feature>/components/` (`project-structure.md`) |
| Any component file over ~200 lines | Split by responsibility. One exported component per file |
| A `'use client'` file over ~150 lines, or one whose JSX is mostly static | Run the procedure above. The static part goes back to the server |
| A client file importing a date, chart, markdown or editor library | Render that part on the server, or defer it with `next/dynamic` |
| One component awaiting two unrelated data sources | Two components, two `<Suspense>` boundaries |
| A whole record passed as a prop when the component reads two fields | A DTO with those two fields |

---

## Decision table

| You're writing… | It is a… |
| --- | --- |
| A page, layout, or section that displays data | Server Component |
| A button, input, toggle, menu or anything with a handler | Client leaf |
| A modal/tabs/accordion that wraps data-heavy content | Client wrapper + server `children` |
| A form that mutates | `<form action={serverAction}>`, plus a client leaf only for pending/result UI |
| A mutation | Server Action (`'use server'`) |
| An endpoint for webhooks, third parties, or client polling | Route Handler (`route.ts`) |
| A redirect/rewrite/header decision before routing | `proxy.ts`, with no data access and no auth decisions |
| Code that reads secrets, the DB, or verifies sessions | `server-only` module |

---

## Auditing a repo's boundary

```bash
# how many client modules, and where
grep -rl "^['\"]use client['\"]" app src components 2>/dev/null | wc -l
# client directive on pages/layouts — each one is a finding
grep -rlE "^['\"]use client['\"]" --include=page.tsx --include=layout.tsx --include=template.tsx app src/app 2>/dev/null
# server modules missing the guard
grep -rLE "import ['\"]server-only['\"]" lib/server src/lib/server server 2>/dev/null
# public env vars — review each name
grep -rhoE "NEXT_PUBLIC_[A-Z0-9_]+" app src lib components 2>/dev/null | sort -u
```

A client directive on a page or layout isn't automatically wrong (an error boundary must be
client), but each one needs a reason that survives a reviewer asking "which part of this
actually needs the browser?"

---

- [ ] New components are Server Components unless they use state, effects, handlers, browser APIs or context.
- [ ] Native HTML (`<details>`, `<form action>`, `<video controls>`) was considered before adding a client component.
- [ ] `'use client'` is on the smallest interactive leaf, never on a page/layout/section to silence an error.
- [ ] Components are split by runtime, data and load time; each independently slow section has its own `<Suspense>`.
- [ ] Third-party client components are re-exported from a client wrapper, not fixed by marking the importing file.
- [ ] Compound components used from Server Components expose named exports, not static properties.
- [ ] Interactive wrappers take server-rendered content as `children` instead of importing it.
- [ ] Providers live in one client module, rendered as deep as their consumers allow.
- [ ] Props crossing the boundary are minimal serializable DTOs — no records, class instances or secrets.
- [ ] Every module touching secrets, the DB or sessions has `import 'server-only'`.
- [ ] No secret was renamed to `NEXT_PUBLIC_*`; new public env vars are genuinely public.
- [ ] Server Action files export only actions; each validates input and checks authz inside.
- [ ] Client data needs are met by server fetches or streamed promises, not `useEffect` fetches.
- [ ] No hydration warnings in the console; no `suppressHydrationWarning` used as a fix.
