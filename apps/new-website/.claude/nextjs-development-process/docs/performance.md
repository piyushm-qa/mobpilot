# Performance

Performance is the most important quality bar for these apps, and the one that degrades
most quietly. No test fails when a route gains 80 KB of JavaScript, when an LCP image loses
its preload, or when two independent requests start running one after the other. Each
change looks harmless. The sum is a slow product. This document owns the budget, the
measurement method, and the playbooks for each Core Web Vital.

It builds on two other documents and doesn't repeat them. `server-client-boundary.md`
decides how much JavaScript a route ships at all. `rendering-and-caching.md` decides how
fast the server can answer. Most large wins come from those two, so read them first.

---

## The budget

| Metric | Budget (p75, field) | Lab smoke test |
| --- | --- | --- |
| **LCP** (Largest Contentful Paint) | ≤ 2.5 s | Lighthouse mobile, throttled |
| **INP** (Interaction to Next Paint) | ≤ 200 ms | TBT ≤ 200 ms as a lab proxy; DevTools interaction profile |
| **CLS** (Cumulative Layout Shift) | ≤ 0.1 | Lighthouse + manual scroll and interact |
| **TTFB** | ≤ 0.8 s | `curl -w '%{time_starttransfer}'` against the production build |
| **Client JS per route** (compressed) | ≤ 150 KB public/content routes; ≤ 250 KB authenticated app routes | Bundle analyzer |
| **Lighthouse Performance** (mobile) | ≥ 90 on public routes | |
| **JS added by one change** | > 20 KB compressed to any route needs a stated reason | Bundle analyzer, before vs after |

These are defaults. A product can set its own numbers in its repo (CI config, a
`PERFORMANCE.md`). The repo's number wins, but a repo with *no* number uses these.

**Field data is the verdict and lab data is the smoke test.** Lighthouse on a fast laptop
can score 98 on a page that is slow on a mid-range Android over 4G. When field data exists
(`useReportWebVitals` piped to analytics, Vercel Speed Insights, RUM, CrUX / PageSpeed
Insights for public URLs), judge by its p75.

---

## Measuring: the only method that counts

1. **Production build, never dev.** `next build && next start`. Dev is unminified,
   unsplit and uncached, so its numbers mean nothing (`development-process.md`).
2. **Lighthouse mobile**, default throttling, three runs, **report the median**. Use an
   incognito window or a headless run with no extensions.
3. **Bundle:** `next experimental-analyze` (Turbopack analyzer, v16.1+). On webpack builds
   use `@next/bundle-analyzer` with `ANALYZE=true`. Record the route's client JS and the
   largest modules in it. v16 removed the per-route size columns from `next build` output,
   so don't rely on them.
4. **Interaction:** the DevTools Performance panel with 4× CPU throttling. Record the
   interaction you changed and read the longest task and the INP the panel reports.
5. **Field, after release:** the analytics pipeline fed by `useReportWebVitals`, or the
   platform's speed insights, over enough traffic to have a stable p75.

**A claimed improvement needs before and after numbers taken with the same method, on the
same route, on the same machine.** "Should be faster" isn't a result. Neither is one
Lighthouse run.

```tsx
// app/_components/web-vitals.tsx — rendered once in the root layout
'use client';
import { useReportWebVitals } from 'next/web-vitals';
export function WebVitals() {
  useReportWebVitals((metric) => {
    // send to the analytics endpoint the repo already uses; navigator.sendBeacon keeps it off the critical path
    navigator.sendBeacon?.('/api/vitals', JSON.stringify(metric));
  });
  return null;
}
```

---

## Where the time goes, in order of usual impact

Work down this list. The first items usually dwarf the last.

1. **Too much client JavaScript**: a `'use client'` too high, heavy libraries on the
   client, or providers at the root (`server-client-boundary.md`).
2. **Server waterfalls and slow TTFB**: sequential awaits, an un-memoized duplicate
   fetch, a route dynamic for no reason (`rendering-and-caching.md`).
3. **The LCP resource is late**: hero image not preloaded, LCP element behind a Suspense
   boundary or rendered on the client, web fonts blocking text.
4. **Third-party scripts** on the critical path: analytics, chat, tag managers.
5. **Layout shift**: images and embeds without dimensions, skeletons that don't match,
   late-injected banners, font swaps.
6. **Re-render cost on interaction**: large client trees, context churn, unvirtualized
   lists.

---

## LCP playbook

**Find the LCP element first.** Lighthouse and the DevTools Performance panel name it.
Optimizing an image that isn't the LCP element is wasted work.

- **It must be in the static shell.** Keep the LCP element (the hero heading, hero image
  or product image) **outside and above** any `<Suspense>` boundary, rendered by a Server
  Component. An LCP element inside a client component waits for hydration. One inside a
  late Suspense boundary waits for the slowest data.
- **LCP image:** `next/image`, rendered by a Server Component, and the only high-priority
  image on the page. On v16 that means `fetchPriority="high"` + `loading="eager"` by default,
  or `preload` in the narrow cases described under "The hero image" below. Use `priority` on
  ≤ v15; v16 deprecates it. Mark exactly one image per page, never a whole grid, and never
  leave it on the default `loading="lazy"`.
- **Correct `sizes`.** A full-width hero without `sizes` downloads the largest variant on a
  phone. Every responsive `next/image` gets a `sizes` that matches its CSS width, e.g.
  `sizes="(max-width: 768px) 100vw, 50vw"`.
- **Text LCP:** `next/font` (self-hosted, preloaded, `size-adjust` fallback) so text
  renders without waiting on a font request. Never load fonts with a CSS `@import` or a
  `<link>` to Google Fonts.
- **TTFB is part of LCP.** A static or partially prerendered shell (○/◐) answers from cache.
  A dynamic route answers only after its slowest awaited fetch. See the waterfall section
  below.

> **Trap:** wrapping the whole page in one `<Suspense>` (or a single route-level
> `loading.tsx`) so it streams. The shell streams, but the shell is just the skeleton,
> and the LCP element is inside the boundary waiting for every fetch. Put boundaries around
> the slow, below-the-fold parts and keep the hero outside them.

---

## INP playbook

INP measures how long the page takes to visibly respond to a tap, click or keypress. It
is mostly a function of how much JavaScript runs on the main thread.

- **Ship less JS.** Every Server Component converted from a client component removes its
  hydration cost entirely. This is the biggest INP lever and it lives in
  `server-client-boundary.md`.
- **Keep urgent updates urgent.** Wrap non-urgent state updates (filtering a large list,
  switching a heavy tab) in `startTransition` or `useDeferredValue`, so the input stays
  responsive.
- **Debounce input-driven work** (search-as-you-type, resize handlers). Never fire a
  request or a heavy recompute on every keystroke.
- **Virtualize long lists** (more than about 100 rich rows) with a windowing library the
  repo already has, or flag adding one (Phase 3).
- **Don't block the main thread.** Move heavy computation (parsing, diffing, large sorts) to
  the server or a Web Worker.
- **Stop re-render cascades.** Split contexts so a frequently changing value doesn't
  re-render every consumer. With Zustand, select narrow slices. Lift state no higher than
  its consumers need (`state-management.md`). The full list of re-render rules is in
  `waterfalls-and-rendering.md`, Part 2.
- **Memoization:** with the React Compiler on (`variants.md`), don't hand-memoize. With
  it off, `memo`/`useMemo`/`useCallback` only where the profiler shows a measured
  re-render cost, never by default.

---

## CLS playbook

- **Every image and embed reserves its space.** `next/image` requires `width`/`height` or
  `fill` inside a sized parent. iframes, videos and ad slots get an explicit `aspect-ratio`
  or min-height.
- **Skeletons match the final layout.** A `loading.tsx` or Suspense fallback must occupy
  the same dimensions as the content that replaces it. A 40 px spinner replaced by a 600 px
  table is a layout shift.
- **Never insert content above existing content** after first paint (cookie banners, promo
  bars, "new version" notices) unless it overlays or its space was reserved.
- **Fonts:** `next/font` applies a metric-matched fallback, so the swap doesn't shift text.
  Hand-loaded fonts do shift.
- **Animate only `transform` and `opacity`.** Animating `height`, `top` or `width` causes
  layout work and can shift neighbours (`ui-and-styling.md`).

---

## Keeping the client bundle small

| Practice | Why |
| --- | --- |
| `'use client'` on leaves only | The single largest lever. See `server-client-boundary.md` |
| Heavy render-only libraries (markdown, syntax highlighting, date formatting, sanitizers) in Server Components | Their code never ships |
| `next/dynamic` for heavy client widgets that aren't needed at first paint (charts, editors, maps, modals' contents) | Splits them out of the route's initial JS. `ssr: false` only inside a client module, only for browser-only widgets |
| Import specific modules, not barrels: `import { format } from 'date-fns/format'` | Barrel files can pull whole libraries into the graph |
| `experimental.optimizePackageImports` for big icon/UI/util libraries the repo uses | Lets the bundler load only the used exports |
| No internal barrel `index.ts` re-exporting a whole `components/` folder | One import drags every sibling component, and its client deps, into the chunk |
| Prefer small, tree-shakeable libraries; check size before adding one (Phase 3) | Every client dependency is paid by every visitor of every route that imports it |
| No runtime CSS-in-JS in new code | Adds runtime JS and blocks Server Components (`variants.md`) |

> **Trap:** a shared `components/index.ts` barrel that re-exports every component. One
> page imports `{ Button }` from it. The chart, the rich-text editor and the date picker
> exported from the same barrel all land in that page's client chunk, because a
> `'use client'` module with side effects can't be safely tree-shaken. The page's JS
> triples with no visible change. Import from the component's own file.

---

## Data and the server: kill waterfalls

The full playbook is `waterfalls-and-rendering.md`: the six waterfall shapes, how to find
them, unnecessary renders on the server and in the browser, and one-round-trip mutations.
The short version:

- **Start independent requests together.** `const [a, b] = await Promise.all([getA(), getB()])`.
  Never `await getA(); await getB();` when `b` doesn't depend on `a`.
- **Fetch where it renders, in parallel components.** Sibling Server Components each
  awaiting their own data inside their own `<Suspense>` run concurrently and stream
  independently.
- **Preload early.** Start a request at the top of the page (`void getReviews(id)`), and
  let the component that needs it call the same `React.cache`-wrapped function later. The
  request is already in flight.
- **No N+1 against the backend.** Rendering a list whose items each `await` a detail call
  is N sequential or N concurrent requests. Ask the backend for a batch endpoint, or
  include the needed fields in the list response (the backend folder's API docs).
- **Pass promises to client islands** and unwrap with `use()`, rather than fetching in
  `useEffect` after hydration (`server-client-boundary.md`).
- Don't call your own Route Handlers from Server Components. That is an extra HTTP hop to
  yourself. Call the data function directly.

---

## Images, fonts, scripts

### Images (`next/image`)

**Every raster content image goes through `next/image`.** A raw `<img>` for a photo, product
shot, avatar or banner is a review finding: it gets no resizing, no modern format, no lazy
loading and no reserved space. The exceptions are SVG icons and logos (an icon component or
inline SVG) and an `<img>` built from `getImageProps()` (art direction, below).

| Prop | Rule |
| --- | --- |
| `alt` | Always. Describe the content. `alt=""` only for decoration |
| `width` + `height`, or `fill` | Required unless the image is statically imported. They set the aspect ratio that reserves space (CLS). With `fill`, the parent is `relative`/`absolute`/`fixed` and has a size |
| `sizes` | Required with `fill`, and on any image whose CSS width changes with the viewport. Without it the browser assumes `100vw`, and a phone downloads a desktop-width file |
| `loading` | Default `lazy`, which is right for everything below the fold. Only the hero/LCP image changes it |
| `quality` | Default 75. Must be in `images.qualities` (see "Quality") |
| `placeholder` | `blur` for large above-fold photos. Automatic for static imports; remote images need a `blurDataURL` |
| `unoptimized` | Only for SVG/GIF the optimizer must not touch, or an external CDN that already resizes (then prefer a `loader`) |

#### The hero image (the LCP element)

The hero image is usually the page's LCP element. Four things must be right:

1. **Rendered by a Server Component, outside and above any `<Suspense>`.** Inside a client
   component it waits for hydration. Inside a Suspense boundary it waits for the slowest data.
2. **High priority, on exactly one image.** On v16 the default recipe is
   `fetchPriority="high"` with `loading="eager"`; the official docs recommend it over
   `preload` in most cases. Use `preload` instead only when the image is discovered late
   (deep in the tree, or behind CSS) **and** the same image is the LCP at every viewport.
   Never combine `preload` with `loading` or `fetchPriority`. On ≤ v15 use `priority`
   (deprecated in v16).
3. **A correct `sizes`,** so a phone downloads a phone-sized file.
4. **The right quality:** usually 75, and at most the 85 step for a large photo where 75
   shows artefacts. Never 100 for a photograph.

```tsx
// app/(marketing)/page.tsx — Server Component
import Image from 'next/image';
import hero from '@/public/images/hero.jpg';   // static import: dimensions and blur are automatic

export default function Home() {
  return (
    <section className="relative h-[60vh] min-h-[420px]">
      <Image
        src={hero}
        alt="Team reviewing a dashboard"
        fill
        sizes="100vw"
        fetchPriority="high"
        loading="eager"
        quality={85}                            // must be listed in images.qualities
        placeholder="blur"
        className="object-cover"
      />
      <h1 className="relative …">…</h1>
    </section>
  );
}
```

**A different hero per breakpoint (art direction)** is two sources, not one image with
`sizes`: say, a portrait crop on phones and a wide one on desktop. Use `getImageProps()` to
build a `<picture>` with one `<source media>` per breakpoint, each with its own `src`,
dimensions and quality, and put `fetchPriority="high"` on the `<img>`. Don't use `preload`
here, because it would preload one source on every viewport. `getImageProps` can't use
`placeholder`.

> **Trap:** `preload` or `fetchPriority="high"` on every card in a product grid "to make it
> faster". Every card now competes for bandwidth with the real LCP element, the `<head>` fills
> with preload links, and LCP gets slower. One image per page is high priority; the rest stay
> lazy.

#### Quality

`images.qualities` is an allowlist, required from v16 (default `[75]`). A `quality` prop that
isn't in the list is coerced to the nearest allowed value, with only a dev warning, so
`quality={90}` in a `[75]` repo ships 75. **Team default: `qualities: [60, 75, 85]`.** Use 60
for thumbnails and avatars, 75 for content images, and 85 for large hero and product photos.
Add a value only for a visible reason. If the source image is low quality, a higher setting
only makes the file bigger.

#### Formats, caching and remote images

- **Formats:** the default is WebP. `formats: ['image/avif', 'image/webp']` gives files about
  20% smaller, but AVIF encodes about 50% slower and every format is cached separately. It's
  worth it for image-heavy public sites behind a CDN, not by default on a self-hosted CPU
  budget (`deployment-and-config.md`). A proxy or CDN in front of Next must forward the
  `Accept` header.
- **Caching:** prefer static imports for images that ship with the app. They are
  content-hashed and cached `immutable`. Optimized remote images live for `minimumCacheTTL`
  (or the upstream `Cache-Control`, whichever is larger) and can't be purged, so change the
  URL to change the image.
- **Remote images:** `images.remotePatterns` with exact hosts and path prefixes, never a
  wildcard host. Local images with query strings need `images.localPatterns` (v16).

### Fonts (`next/font`)

At most two families. Use variable fonts where available, with
`subsets` limited to what the product needs. Define fonts once in the root layout as CSS
variables and consume them through Tailwind tokens.

### Third-party scripts (`next/script` / `@next/third-parties`)

| Strategy | Use for |
| --- | --- |
| `beforeInteractive` | Almost never: consent managers that legally must run first |
| `afterInteractive` (default) | Tag managers and analytics that need early page views |
| `lazyOnload` | Chat widgets, feedback widgets, anything not needed until idle |
| `@next/third-parties` (`GoogleTagManager`, `GoogleAnalytics`, `YouTubeEmbed`) | Pre-optimized wrappers. Prefer them over hand-rolled snippets |

Every new third-party script is a Phase 3 flag with its weight and the routes it loads on.
Load it only on the routes that need it, not in the root layout by default.

---

## Navigation performance

- Use `<Link>` for internal navigation so prefetching works. `router.push` from an
  `onClick` doesn't prefetch.
- Every dynamic segment gets a `loading.tsx` or a Suspense boundary, so prefetch has a
  shell to fetch and navigation shows feedback instantly (`rendering-and-caching.md`).
- Keep layouts light. A layout re-renders on navigation into it but persists across
  navigation between its children, so state and data placed there are shared deliberately,
  not by accident (`routing-and-layouts.md`).

---

## Runtime

Node.js is the default and the right choice. The edge runtime is a Phase 4 decision: it
lacks most Node APIs and DB drivers, and moving rendering to the edge doesn't help when the
backend it calls is in one region. Latency to the data usually dominates latency to the
user.

---

## Performance review checklist (every PR touching a route)

Record these in the PR description. The `nextjs-performance-audit` skill has the report
template.

- [ ] Route render mode after the change (○/●/◐/ƒ) matches the intended one.
- [ ] Route client JS before → after (compressed), within budget; > 20 KB increase justified.
- [ ] No new `'use client'` above leaf level; no new client dependency without size noted.
- [ ] LCP element identified and in the static shell. Its image is the page's only high-priority image: `fetchPriority="high"` + `loading="eager"` (or `preload` alone where it fits) on v16, `priority` on ≤ v15, with a correct `sizes` and an allowlisted `quality`.
- [ ] Every raster image uses `next/image` (or `getImageProps` for art direction), with `alt`, reserved dimensions, and `sizes` wherever it is `fill` or responsive.
- [ ] No new sequential awaits for independent data; repeated reads wrapped in `React.cache` (`waterfalls-and-rendering.md`).
- [ ] Every image/embed/skeleton reserves its final dimensions; no content inserted above the fold after paint.
- [ ] Fonts via `next/font`; scripts via `next/script` with the lightest viable strategy, on the routes that need them only.
- [ ] Heavy, below-the-fold client widgets loaded with `next/dynamic`.
- [ ] Lighthouse mobile median of 3 on the production build: before → after, recorded.
- [ ] Interaction changes profiled with 4× CPU throttling; no long task over 200 ms introduced.
