# Variants — detect before you write

"It's a Next.js app" settles less than it sounds. A v14 Pages Router site, a v15 App Router
app on the old fetch-caching defaults, and a v16 app with Cache Components on don't agree
on how data is cached, where auth can run, what `params` is, or how to lint. Code that is
correct in one can be a bug in another, and some of those bugs don't fail the build.

This file lists every axis these repos diverge on, how to **detect** which variant you're
in, and what each variant implies. Read it before applying anything from the other
documents as universal.

**The rule: never assume an axis. Detect it, or open a sibling file and copy that.**

---

## Quick detection

Run from the repo root (or the app's folder inside a monorepo). One pass answers most axes:

```bash
# versions
grep -oE '"(next|react|react-dom|typescript)": *"[^"]*"' package.json
node -p "require('next/package.json').version" 2>/dev/null   # installed, not declared
# router
ls -d app src/app pages src/pages 2>/dev/null
# config flags that change the rules
grep -nE "cacheComponents|experimental|ppr|dynamicIO|reactCompiler|output|cacheHandler|basePath|i18n" next.config.* 2>/dev/null
# proxy vs middleware
ls proxy.ts src/proxy.ts middleware.ts src/middleware.ts 2>/dev/null
# data source
grep -oE '"(mongoose|mongodb|@prisma/client|drizzle-orm|sequelize|axios|@tanstack/react-query|swr|@apollo/client|graphql)": *"[^"]*"' package.json
grep -rlE "API_URL|BACKEND_URL|API_BASE" .env.example .env* 2>/dev/null | head -3
# auth
grep -oE '"(next-auth|@auth/core|better-auth|@clerk/nextjs|@supabase/ssr|iron-session|jose|lucia)": *"[^"]*"' package.json
# UI + styling
grep -oE '"(tailwindcss|@radix-ui/[a-z-]+|antd|@mui/material|@chakra-ui/react|styled-components|@emotion/react|framer-motion|motion)": *"[^"]*"' package.json | sort -u | head
ls components.json 2>/dev/null && echo "shadcn/ui configured"
# client state
grep -oE '"(zustand|jotai|@reduxjs/toolkit|nuqs)": *"[^"]*"' package.json
# deploy target signals
ls vercel.json Dockerfile docker-compose.yml 2>/dev/null; grep -n '"output"' next.config.* 2>/dev/null
# monorepo
ls turbo.json nx.json pnpm-workspace.yaml 2>/dev/null
```

Use the **installed** version (`node_modules/next/package.json`), not the declared range. A
`^15.0.0` range can resolve to any 15.x, and minor versions changed defaults.

---

## The axes

### Next.js version

| Variant | What changes | Implication |
| --- | --- | --- |
| **16.x** (baseline) | Turbopack default; `proxy.ts`; async-only `params`/`searchParams`/`cookies()`/`headers()`; `cacheComponents`, `'use cache'`, `cacheLife`/`cacheTag` stable; `updateTag`; `revalidateTag(tag, profile)` needs two args; `next lint` removed; parallel-route slots need `default.tsx`; image defaults changed | Everything in this set applies as written |
| **15.x** | Async request APIs with a sync fallback that warns; `fetch` **not cached by default**, GET Route Handlers not cached by default, client router cache doesn't reuse page segments by default; `'use cache'` only behind `experimental.dynamicIO`/`useCache`, with `unstable_cacheLife`/`unstable_cacheTag`; `unstable_cache` for non-fetch data; `middleware.ts` | Follow the "(v15)" notes in `rendering-and-caching.md`. Don't use `updateTag` or two-arg `revalidateTag`: they don't exist yet |
| **14.x** | `fetch` **cached by default** (`force-cache`); sync `params`/`cookies()`; React 18; `middleware.ts` | Every `fetch` without `cache: 'no-store'` or `revalidate` is cached forever. Audit before assuming freshness. Must be ≥ 14.2.25 (CVE-2025-29927) |
| **≤ 13** | Pages Router era; early App Router | Maintenance only. Raise an upgrade rather than building new features on it |

The upgrade path is codemods first: `npx @next/codemod@canary upgrade latest`. An upgrade
is a Phase 4 R&D item with its own verification pass. It never rides along with a feature.

### Router

**Detect:** `ls -d app src/app pages src/pages`.

| Variant | Implication |
| --- | --- |
| App Router only (baseline) | Everything here applies |
| Pages Router only | Legacy. Use `getStaticProps`/`getServerSideProps`/`getStaticPaths` as the repo does; no Server Components, no Server Actions. **New routes are a migration decision**, not something to slip into a feature |
| Mixed (`app/` + `pages/`) | Incremental migration in progress. New routes go in `app/`. A path must not exist in both. Shared components used by both routers must not import `next/navigation` (App only) **and** `next/router` (Pages only); check the sibling |

### Cache Components (`cacheComponents`)

**Detect:** `grep -n cacheComponents next.config.*` (v16), or `dynamicIO` / `ppr` under
`experimental` (v15 canary-era).

| Variant | Model |
| --- | --- |
| **On** | Dynamic by default. Prerender everything that doesn't read runtime data into a static shell; runtime data must be inside `<Suspense>` or in a `'use cache'` scope, and the build fails otherwise. `'use cache'` + `cacheLife` + `cacheTag` replace route segment config (`export const revalidate`, `dynamic = 'force-static'`) |
| **Off** | The previous model: routes are static or dynamic as a whole, decided by whether they call dynamic APIs; caching via `fetch` options, `export const revalidate`, `unstable_cache` (v15) |

**Turning it on is a Phase 4 decision.** It changes the rendering of every route, and the
build will fail on every route that reads runtime data outside `<Suspense>`. Don't flip it
to make one feature work. See `rendering-and-caching.md` for both models.

### Proxy vs middleware

**Detect:** `ls proxy.ts src/proxy.ts middleware.ts src/middleware.ts`.

| Variant | Notes |
| --- | --- |
| `proxy.ts`, exported `proxy` (v16) | Node.js runtime |
| `middleware.ts` (≤ v15, or not yet migrated on v16) | Edge runtime by default on ≤ v15: no Node APIs, no DB drivers. Deprecated on v16, codemod available |
| Neither | Fine. Nothing requires one |

Either way, **it is not an auth boundary.** It can redirect a visitor without a session
cookie for UX. It can't be the check that protects data. See `auth-and-security.md`.

### Data source

**Detect:** the data-source grep above, plus `grep -rl "server-only" src app lib 2>/dev/null | head`.

| Variant | Shape | Implication |
| --- | --- | --- |
| **BFF over the in-house Express API** (MERN default) | Server Components / Server Actions call the Express API server-to-server via a data access layer, forwarding the user's auth cookie | The backend folder owns contracts, errors and sessions. The Next server must not invent its own auth. See `data-fetching-and-mutations.md` |
| Direct database (Mongoose / Prisma / Drizzle) from Next | Data access layer under `lib/server/` or `server/` with `import 'server-only'` | Connection pooling and serverless cold starts matter. Mongoose needs a cached global connection. Authz lives in the DAL |
| Headless CMS | SDK or `fetch` against the CMS, often with webhooks calling `revalidateTag` | Content is cacheable and tag-driven, and drafts use `draftMode()`. Also see the React folder's `frontend-conventions.md` block-registry section |
| Client-only fetching (legacy shape) | `useEffect` + axios, or TanStack Query, against the public API from the browser | Usually a sign of a Pages-Router-era or SPA-era port. New data needs belong on the server unless they genuinely need client polling. Don't spread the shape |

A repo can combine these, for example the CMS for marketing routes and the Express API for
the app. Detect per route group.

### Auth mechanism

**Detect:** the auth grep above, plus `grep -rn "cookies()" app lib src 2>/dev/null | head`.

| Variant | Notes |
| --- | --- |
| Express-issued session/JWT in an `httpOnly` cookie, read and forwarded by Next | MERN default. Next verifies by asking the API or by verifying the JWT signature server-side. Never decode-without-verify |
| Auth.js (`next-auth` v5 / `@auth/core`) | `auth()` helper on the server; check it in the DAL and in every Server Action |
| Hosted (Clerk, Supabase, etc.) | Follow the provider's App Router SDK; still check per action and per record |
| Token in `localStorage` read by client code | Legacy. Breaks SSR (the server can't see it) and violates the React folder's `security.md`. Flag it; don't extend it |

### UI library and styling

**Detect:** the UI grep above, plus `ls components.json` and
`grep -n "@import \"tailwindcss\"\|@tailwind" app/globals.css src/app/globals.css 2>/dev/null`.

| Variant | Implication |
| --- | --- |
| Tailwind v4 + shadcn/ui (baseline) | `components/ui/` is owned source code, added via the shadcn CLI; tokens in CSS variables. See `ui-and-styling.md` |
| Tailwind v3 | `tailwind.config.*` exists and the CSS uses `@tailwind` directives. Don't mix in v4 syntax; the upgrade is its own task |
| Component library (MUI, AntD, Chakra) | Their theme owns styling. Most need a client provider and emotion/CSS-in-JS setup for the App Router, and they add client JS to every route. Check how the sibling route keeps them out of Server Components |
| Runtime CSS-in-JS (styled-components, emotion) | Can't be used in Server Components without a registry, and adds client cost. Don't introduce it into a repo that doesn't already have it |

### Client state and data libraries

**Detect:** the client-state grep above.

| Variant | Note |
| --- | --- |
| None beyond React state + URL | Baseline. Keep it that way unless `state-management.md`'s ladder says otherwise |
| Zustand | Must be a per-request store provided through context, never a module-level store read during SSR |
| Redux Toolkit | Legacy for Next. Same per-request rule (`makeStore` in a provider). Don't extend it to new features without a reason |
| TanStack Query / SWR | Legitimate for client-side polling, infinite lists and optimistic UIs. Not a replacement for Server Component fetching |
| nuqs | URL state library; preferred for filters, sort and pagination |

### Deploy target

**Detect:** `vercel.json`, `Dockerfile`, `output` in `next.config.*`.

| Variant | Implication |
| --- | --- |
| Vercel | Cache, image optimization and ISR are managed by the platform |
| Self-hosted Node (`output: 'standalone'` in Docker) | `sharp` for images; **more than one instance needs a shared cache handler**, otherwise each instance has its own cache and revalidation reaches only one. See `deployment-and-config.md` |
| Static export (`output: 'export'`) | No server: no Server Actions, no dynamic routes without `generateStaticParams`, no Route Handlers beyond GET-static, no `cookies()`. Much of this set does not apply; check before using any server feature |

### React Compiler

**Detect:** `grep -n reactCompiler next.config.*` and
`grep -o '"babel-plugin-react-compiler"' package.json`.

On: don't hand-add `useMemo`/`useCallback`/`memo` for render performance, because the
compiler does it, and manual memoization adds noise. Off (the default): memoize only what
profiling shows matters (`performance.md`).

### Other axes

| Axis | Detect | Note |
| --- | --- | --- |
| Monorepo | `turbo.json`, `pnpm-workspace.yaml`, `nx.json` | Shared UI packages need `transpilePackages`; check the sibling app's `next.config` |
| i18n | `grep -rl "next-intl\|next-i18next\|\[locale\]" app src 2>/dev/null` | A `[locale]` segment changes static params, metadata alternates and proxy rewrites |
| Package manager | lockfile | Use the one whose lockfile exists. Never commit a second lockfile |
| `src/` directory | `ls -d src/app` | All paths in these docs are relative to wherever `app/` actually lives |
| Truncation policy | product decision | Same axis as the React folder's `variants.md`. Check it before any ellipsis |

---

## Genuinely universal across these repos

- **React and TypeScript.** No JS-only Next.js repo is assumed. If you find one, match it.
- **`package.json` and `next.config.*` are where every axis starts.** An absent field is
  itself the answer.
- **The non-negotiables in the README hold in every variant.** These are the boundary, no
  per-user data in a shared cache, auth checked at the data, and the performance budget.
  A variant changes *how* you meet them, not *whether*.

Everything else is a detected fact. **Verify before relying on a count or an absolute.**
Where this document and the repo disagree on shape, the repo is right.

---

- [ ] Read the installed `next` version, not the declared range.
- [ ] Confirmed the router (App / Pages / mixed) and where `app/` lives.
- [ ] Checked `cacheComponents` (or v15 `dynamicIO`/`ppr`) before reasoning about caching.
- [ ] Confirmed proxy vs middleware, and did not treat either as an auth boundary.
- [ ] Identified the data source per route group (Express BFF / direct DB / CMS / client).
- [ ] Identified the auth mechanism and where the session is verified.
- [ ] Identified the UI library and Tailwind major version before writing styles.
- [ ] Checked the deploy target before relying on ISR, the image optimizer or a shared cache.
- [ ] Checked React Compiler before adding or removing manual memoization.
