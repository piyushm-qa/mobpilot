# Project structure

Where files go in a Next.js app built to these guidelines, and why the layout is shaped
around the server/client split rather than around file types. **Check `variants.md`
first**: an existing repo's layout is a detected fact. If it already has a working
convention, match it for the whole change — a feature built half in one layout and half
in another is two things to learn instead of one. Restructuring an existing repo is an R&D
decision (`development-process.md`, Phase 4), never a side effect of a feature.

The tree below is the **target shape for new apps** and the shape to grow toward when a
repo has no convention yet.

---

## The target layout

```
src/
├── app/                          # ROUTING ONLY — thin page/layout files
│   ├── (marketing)/              # public, static, SEO-facing
│   ├── (auth)/                   # sign-in / sign-up shell
│   ├── (app)/                    # authenticated application shell
│   │   └── orders/
│   │       ├── page.tsx          # awaits params, calls the DAL, renders feature components
│   │       ├── loading.tsx
│   │       └── [orderId]/page.tsx
│   ├── api/                      # route.ts handlers for EXTERNAL callers only
│   ├── layout.tsx                # root layout: <html>, fonts, root providers
│   ├── not-found.tsx
│   └── global-error.tsx
├── features/
│   └── orders/
│       ├── components/           # feature UI — server components by default
│       │   ├── orders-table.tsx
│       │   └── order-status-filter.client.tsx   # see naming below
│       ├── server/               # 'server-only' — never imported by client code
│       │   ├── queries.ts        # DAL reads
│       │   └── actions.ts        # 'use server' mutations
│       ├── schemas.ts            # zod schemas shared by form + action
│       └── types.ts
├── components/
│   ├── ui/                       # shadcn/ui primitives (owned, editable source)
│   └── layout/                   # shells, headers, nav shared across features
├── lib/
│   ├── server/                   # server-only infra: api-client, auth, env
│   ├── client/                   # browser-only infra: analytics, storage helpers
│   └── utils.ts                  # isomorphic pure helpers (cn(), formatters)
├── hooks/                        # cross-feature client hooks
├── stores/                       # cross-feature client stores (rare — state-management.md)
├── styles/globals.css            # Tailwind entry + design tokens
└── env.ts                        # validated env (server/client split)
```

**`app/` is for routing, not for logic.** A `page.tsx` should read like a table of
contents: await params, call one or two DAL functions, compose feature components. When a
page file grows past a screen or two, the logic belongs in `features/<feature>/`. This is
the same god-component failure the React folder's `design-patterns.md` documents, and the
fix is the same — extract, don't append.

**`features/<feature>/` owns everything specific to one domain area**: its components, its
server reads and actions, its schemas and types. Nothing outside a feature imports another
feature's internals; once two features need the same thing, promote it to `components/`,
`lib/` or `hooks/`. This mirrors the strict per-module rule in the React folder's
`frontend-conventions.md`.

**The `server/` folders are the boundary made visible.** Every file under `features/*/server/`
and `lib/server/` starts with `import 'server-only'` (or `'use server'` for action files).
A reviewer can see at a glance that a client file importing from a `server/` path is wrong,
and the build enforces it. Boundary rules themselves are `server-client-boundary.md`.

> **Trap:** a single `lib/api.ts` imported by both server and client code, holding the API
> base URL, a token-attaching fetch wrapper and a couple of pure helpers. The first client
> component that imports one of the pure helpers drags the whole module — and any secret it
> references — toward the client bundle. Split by runtime: `lib/server/`, `lib/client/`,
> and only genuinely isomorphic pure code at `lib/` root.

---

## Colocation inside `app/`

Files colocated in a route folder are safe — only `page.tsx` and `route.ts` make a segment
reachable. Still, **prefer private folders (`_components/`, `_lib/`) for anything colocated
in `app/`**, so it is obvious from the tree what is a route and what is not, and so a
future `page.tsx` added nearby never collides with it.

Colocate in `app/` only what is genuinely used by one route and nowhere else. The moment a
second route needs it, move it to its feature folder.

---

## Naming

| Kind | Convention | Example |
| --- | --- | --- |
| Route folders | kebab-case (they are URLs) | `app/(app)/order-history/` |
| Component files | kebab-case file, PascalCase export | `orders-table.tsx` → `export function OrdersTable` |
| Client-component files | kebab-case + `.client.tsx` suffix **if the repo uses it**, otherwise match the sibling | `order-status-filter.client.tsx` |
| Hooks | `use-` prefix, kebab-case | `use-debounced-value.ts` |
| Server Action files | `actions.ts` inside a `server/` folder | `features/orders/server/actions.ts` |
| DAL files | `queries.ts` inside a `server/` folder | `features/orders/server/queries.ts` |
| Zod schemas | `schemas.ts`, PascalCase schema names | `CreateOrder` |

shadcn/ui generates kebab-case files with PascalCase exports, which is why new code uses
the same casing. **If the repo already uses PascalCase component files** (the React
folder's convention), match the repo — consistency inside one repo beats this table.

**Named exports for everything except the files Next.js requires to be default exports**
(`page`, `layout`, `template`, `loading`, `error`, `not-found`, `default`,
`global-error`, `opengraph-image`, …). Named exports make renames and "find usages"
reliable.

---

## Imports

- **One path alias, `@/*` → `src/*`**, configured in `tsconfig.json`. No deep relative
  chains (`../../../`) across feature boundaries.
- **No barrel files (`index.ts` re-exporting a folder) in app code.** A barrel turns
  "import one helper" into "evaluate every module in the folder", which costs dev-server
  time, defeats tree-shaking for some packages, and is the classic way a server-only module
  gets pulled into a client graph through an innocent-looking import. `performance.md`
  covers the bundle side; `optimizePackageImports` handles third-party libraries that ship
  as barrels.
- **Import order is the linter's job**, not a review comment.

> **Trap:** `components/ui/index.ts` re-exporting every shadcn primitive "for convenience."
> Every page that imports `Button` from the barrel now pulls the module graph of the
> dialog, the calendar and the command palette into its analysis, and a single client
> primitive in that barrel can drag `'use client'` modules into places nobody intended.
> Import each primitive from its own file.

---

## Environment variables and config

- **`env.ts` validates every environment variable with zod at startup**, split into a
  server schema and a client schema. Server-only values are never prefixed
  `NEXT_PUBLIC_`; client values must be, and are inlined at build time. The rules are
  `auth-and-security.md` (leaks) and `deployment-and-config.md` (build-time vs runtime).
- **Code reads `env.X`, never `process.env.X` directly.** One place to see what the app
  depends on, and a crash at boot instead of `undefined` deep in a request.
- `next.config.ts`, `tsconfig.json`, `eslint.config.mjs`, `components.json` (shadcn) and
  `postcss.config.mjs` live at the repo root.

---

## Monorepos

In a monorepo (detected in `variants.md`), the Next.js app lives in `apps/<name>/` and the
layout above applies inside it. Shared UI goes in `packages/ui`, shared zod schemas and
API types in a `packages/` contract package consumed by both the Next app and the Express
API — that is the cheapest way to stop the endpoint-drift bug the React folder's
`security.md` describes. Each internal package must be listed in `transpilePackages` if it
ships untranspiled TypeScript.

---

## Checklist

- [ ] Matched the repo's existing layout; did not restructure as part of a feature.
- [ ] `app/` files are thin — params, DAL calls, composition; logic lives in `features/`.
- [ ] Every file under a `server/` folder starts with `import 'server-only'` or
      `'use server'`; no client file imports from a `server/` path.
- [ ] No module mixes server-only code with helpers that client components import.
- [ ] Colocated non-route files in `app/` use `_private` folders.
- [ ] File and export naming matches the table above, or the sibling file where the repo
      differs.
- [ ] No new barrel `index.ts` files; imports use the `@/` alias.
- [ ] Environment variables are read through the validated `env.ts`, never raw
      `process.env`.
