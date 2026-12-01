---
name: nextjs-performance-audit
description: Measure, locate and fix performance problems in the team's Next.js App Router repos — Core Web Vitals (LCP, INP, CLS, TTFB), client JS per route, server/client boundary placement, data waterfalls, image/font/script loading, and routes rendered dynamically by accident — then re-measure with the same method and report a before/after table. Use when a route is slow, a Web Vital regressed, a bundle grew, before a release of a public route, or when asked to "optimise" or "speed up" anything in a Next.js repo. Do NOT use to make a feature change — that is `nextjs-developer`; fold perf fixes into a feature only when the fix is in scope. Do NOT use on a non-Next React app — use `react-component-performance` / `web-performance-optimization`. Do NOT report an improvement without measured numbers from before and after.
---

# Next.js performance audit

Performance is the first concern of this guideline set, and the most frequently faked. A
"perf fix" that was never measured is a guess with a commit message. This skill is a loop:
**measure → locate → fix the biggest thing → re-measure the same way → report numbers.**

Budgets live in `performance.md` (Core Web Vitals at p75, client JS per route, Lighthouse
gate). Cite them; do not redefine them here. A repo's own budget, if it states one, wins.

## Do this first

1. **Read `development-process.md`, `variants.md`, `performance.md`.**
2. **Detect** the version and caching mode — the fixes differ:

| Axis | How to check | Why it matters |
| --- | --- | --- |
| Next version | `grep '"next":' package.json` | v16 dropped per-route sizes from `next build`; analyser differs |
| Bundler | `next build` output, `--webpack` flag in scripts | Turbopack → `next experimental-analyze`; webpack → `@next/bundle-analyzer` |
| Cache Components | `grep -n cacheComponents next.config.*` | Decides whether the fix is `'use cache'`/Suspense or segment config |
| React Compiler | `grep -n reactCompiler next.config.*` | Decides whether manual `memo`/`useMemo` is the fix or noise |
| Deploy target | Vercel / standalone / export | Field data source; image optimisation path |

3. **Pick the routes.** The ones reported slow, plus the top traffic public routes. Never "the
   app" — perf is per route.

## Step 1 — Baseline (write the numbers down before touching code)

- **Field data first**, if it exists: `useReportWebVitals` sink, RUM, Vercel Speed Insights,
  CrUX. p75, per route, per device class. Field data is the verdict.
- **Lab:** Lighthouse, **mobile, throttled**, against a production build (`next build && next
  start`, or a preview deploy) — never against `next dev`, which is unoptimised and meaningless
  for perf. Three runs, take the median.
- **Bundle:** `npx next experimental-analyze` (Turbopack, v16.1+) or `@next/bundle-analyzer`
  (webpack). Record client JS per audited route, compressed.
- **Server:** TTFB of the document; server timing of the slowest data call if available.

## Step 2 — Locate

Run these audits in order; each has a grep or a tool, not an impression.

| Audit | How | What a finding looks like |
| --- | --- | --- |
| Boundary | `grep -rln "^['\"]use client" app components features \| wc -l`, then list any in `layout.tsx` / `page.tsx` / `template.tsx` | `'use client'` on a page or layout; a large component made client for one handler; a provider wrapping the root that only one subtree needs |
| Heavy client deps | analyser treemap | date/chart/editor/markdown libraries in a route's client chunk; a whole icon set; a server-only lib leaking into client |
| Barrel imports | `grep -rn "from '@/components'" ` and package barrels | importing one item pulls the module graph; fix with direct imports or `optimizePackageImports` |
| Waterfalls | read the route's server tree top-down; `logging.fetches` in dev; MCP `get_request_insights`; the greps in `waterfalls-and-rendering.md` | sequential `await`s that don't depend on each other; a layout awaiting runtime data or `params` at its top level; client `useEffect` fetch after hydration; two `useSuspenseQuery` calls in a row; N + 1 rows |
| Re-renders | React DevTools Profiler with "Highlight updates" on the slow interaction | a keystroke re-rendering the whole page; a context holding fast-changing values; state lifted into a page-level wrapper; index or random keys |
| Accidentally dynamic | build output route markers; `grep -rn "cookies()\|headers()\|searchParams" app` | one `cookies()` in a layout making every child dynamic; un-Suspensed runtime data |
| LCP element | Lighthouse "LCP element" | hero `<img>` not `next/image`; LCP image not the page's one high-priority image (`fetchPriority="high"` + `loading="eager"`, or `preload`, on v16; `priority` on ≤ v15), lazy-loaded, missing `sizes`, or at a `quality` outside `images.qualities`; several images marked high priority; LCP text waiting on a web font or client render |
| CLS | Lighthouse layout-shift list | images without dimensions; skeleton sized differently from content; font swap without `next/font`; late-injected banners |
| INP | Performance panel, long tasks on interaction | heavy re-render on keystroke; synchronous work in handlers; un-transitioned state updates; third-party scripts on main thread |
| Third parties | `grep -rn "<script\|next/script" app` | `beforeInteractive`/`afterInteractive` for scripts that can be `lazyOnload` or a worker; tag managers in the root layout |

## Step 3 — Fix, biggest impact first

Order: (1) wrong boundary and accidental client trees, (2) waterfalls and accidental dynamic
rendering, (3) LCP resource priority, (4) heavy client deps → `dynamic()` / server rendering /
lighter lib, (5) CLS reservations, (6) INP — transitions, deferred work, memoisation where the
compiler is off. One fix per commit so each can be measured and reverted alone. Playbooks for
each are in `performance.md`.

**Do not** add `useMemo`/`memo` everywhere as a "fix" — with React Compiler on it is noise;
with it off it is a targeted tool for a measured re-render, not a blanket.

## Step 4 — Re-measure with the identical method

Same build mode, same device profile, same throttling, same routes, same number of runs. A
before/after taken with different methods is not a comparison. Field numbers take days to
move — report lab now, and state that field confirmation is pending.

## Step 5 — Report

```markdown
## Perf audit — <route(s)>

Method: Lighthouse mobile throttled, median of 3, `next start` production build; analyser: <tool>
Budget source: performance.md (or repo override: <path>)

| Route | Metric | Before | After | Budget | Status |
| --- | --- | --- | --- | --- | --- |
| /products | LCP (lab) | 3.4 s | 2.1 s | ≤ 2.5 s | pass |
| /products | Client JS (gz) | 212 KB | 141 KB | ≤ 150 KB | pass |
| /products | CLS (lab) | 0.14 | 0.02 | ≤ 0.1 | pass |

Changes (one line each, with the commit/file):
- …

Not measured / pending: field p75 (needs ~7 days of traffic), INP under real input, tablet.
Remaining over budget: …
```

> **Trap:** auditing on `next dev`. Dev mode is unminified, compiles on demand and disables
> most optimisations — every number it produces is wrong, and "fixes" chosen from it can make
> production slower.

> **The failure this prevents:** a PR titled "perf improvements" that memoises thirty
> components, measured by nothing. Review cannot tell whether it helped, the next regression
> cannot be bisected against it, and the actual cause — a `'use client'` on the layout — is
> still there.

## Load alongside

`react-best-practices` (Vercel rule set — `async-*`, `bundle-*`, `server-*`, `rerender-*`),
`web-performance-optimization`, `react-component-performance` for a single slow component,
`fixing-motion-performance` for jank, `vercel-optimize` for a deployed Vercel app.

## References

| File | When |
| --- | --- |
| `performance.md` | Budgets and the fix playbooks — the owner |
| `server-client-boundary.md` | Boundary audit fixes |
| `rendering-and-caching.md` | Accidental-dynamic and caching fixes |
| `waterfalls-and-rendering.md` | The six waterfall shapes, how to find them, re-render fixes |
| `data-fetching-and-mutations.md` | DAL shape, preload, parallel fetching |
| `ui-and-styling.md` | CLS-safe skeletons, animation performance |
| `testing.md` | Putting the budget into CI once fixed |
| `nextjs-bugs.md` | Known perf-shaped bugs |
| `mcp-servers.md` | `next-devtools-mcp` and browser tooling for measurement |
