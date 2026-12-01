# UI and styling

How UI is built in these Next.js apps: Tailwind CSS v4 for styling, shadcn/ui (on Radix
primitives) for components, `lucide-react` for icons, `next-themes` for dark mode. **Detect
the UI library first** (`variants.md`) — a repo built on another component library keeps
its library; its theming system owns styling, and you do not hand-roll a second pattern
beside it. The rules about *where* a component renders (server vs client) still apply
whatever the library.

Performance of images, fonts and third-party scripts is `performance.md`. The
truncation-policy axis is the React folder's `variants.md` and applies unchanged.

---

## Server-first components, client islands

**A UI component is a Server Component unless it needs interactivity.** Static markup —
cards, tables, badges, headings, layouts, most of a page — renders on the server and ships
zero JavaScript. Only the part that handles an event, holds state, or touches a browser API
becomes a client component, and it stays as small as the interaction it serves.

```tsx
// order-card.tsx — server component (no directive)
import { Card, CardHeader, CardContent } from '@/components/ui/card';
import { OrderActionsMenu } from './order-actions-menu'; // 'use client' — only the menu

export function OrderCard({ order }: { order: OrderSummary }) {
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <h3 className="text-base font-semibold">{order.number}</h3>
        <OrderActionsMenu orderId={order.id} />
      </CardHeader>
      <CardContent>{/* static detail rendered on the server */}</CardContent>
    </Card>
  );
}
```

- **shadcn primitives are mixed.** `Button`, `Card`, `Badge`, `Table`, `Separator` are
  plain components a Server Component can render. `Dialog`, `DropdownMenu`, `Popover`,
  `Tabs`, `Select`, `Tooltip` and anything built on Radix state carry `'use client'`
  — a Server Component can still render them and pass server-rendered children into them.
- **Do not add `'use client'` to a whole section because one child is interactive.** Pass
  the static content as `children` into the interactive wrapper. The full composition
  rules are `server-client-boundary.md`.

> **Trap:** a `button` built as a client component just to attach `onClick={() =>
> router.push('/x')}`. That is a link. Use `<Link>` (styled with `buttonVariants()` or
> `<Button asChild>`) — it works before hydration, it prefetches, it is announced correctly
> to screen readers, and it ships no extra JavaScript.

---

## Tailwind v4 and design tokens

Tailwind v4 is configured in CSS, not in `tailwind.config.js`. The entry stylesheet
imports Tailwind and declares tokens; shadcn's generated theme maps CSS variables into
Tailwind's theme.

```css
/* styles/globals.css — illustrative */
@import "tailwindcss";
@custom-variant dark (&:is(.dark *));

:root {
  --background: oklch(1 0 0);
  --foreground: oklch(0.145 0 0);
  --primary: oklch(0.205 0 0);
  --radius: 0.625rem;
}
.dark {
  --background: oklch(0.145 0 0);
  --foreground: oklch(0.985 0 0);
  --primary: oklch(0.922 0 0);
}
@theme inline {
  --color-background: var(--background);
  --color-foreground: var(--foreground);
  --color-primary: var(--primary);
}
```

- **Colors, radii, spacing and type come from tokens.** `bg-primary`, `text-foreground`,
  `rounded-lg` — never `bg-[#1d4ed8]` or an inline `style={{ color }}`. An arbitrary value
  type-checks and lints clean, so nothing catches the first one; a UI with a dozen
  near-identical brand blues got there one arbitrary value at a time (the same rule as the
  React folder's `frontend-conventions.md`).
- **Every token has a light and a dark value.** A token added to `:root` without a `.dark`
  counterpart is a dark-mode bug that does not exist in light mode.
- **Merge classes with `cn()`** (`clsx` + `tailwind-merge`, in `lib/utils.ts`) so a caller's
  `className` overrides a component's default instead of fighting it.
- **Variants with `cva`** (class-variance-authority), the way shadcn components already do.
  No ternary soup of class strings across a component.
- **No dynamic class-name construction** — `` `text-${color}-500` `` is invisible to
  Tailwind's scanner and silently produces no CSS. Map to full class names.

---

## shadcn/ui: you own the source

shadcn copies component source into `components/ui/`; there is no package to upgrade.

- **Add components with the CLI** (`npx shadcn@latest add <component>`) so the generated
  file matches `components.json` (style, aliases, icon library). Do not hand-copy a
  component from another repo — that is the copy-drift trap the React folder's
  `design-patterns.md` describes for the auth shell.
- **Edit primitives deliberately, not per-feature.** A change to `components/ui/button.tsx`
  changes every button in the app. Feature-specific variations belong in a wrapper under
  the feature, or a new `cva` variant on the primitive if it is genuinely reusable.
- **Keep `components/ui/` free of feature logic** — no data fetching, no Server Actions, no
  knowledge of which page it is on.

---

## Dark mode without a flash

Use `next-themes` with `attribute="class"`. The theme is only known on the client, so:

- Put the `ThemeProvider` (a client component) in the root layout, wrapping `children`,
  and add `suppressHydrationWarning` to `<html>` — `next-themes` sets the class before
  hydration via an inline script, which intentionally differs from the server HTML.
- **Never render theme-dependent markup from `useTheme()` during the first render** (a
  sun vs moon icon, a theme-specific logo). The server does not know the theme; render
  both and hide one with `dark:` classes, or render after mount.

> **Trap:** `const { theme } = useTheme(); return theme === 'dark' ? <Moon/> : <Sun/>`.
> The server renders one icon, the client hydrates with the other: a hydration warning and
> a visible flip on every load. CSS-driven (`hidden dark:block`) is flash-free and needs no
> JavaScript.

---

## Responsive layout

- **Mobile-first.** Base classes are the phone layout; `sm:` / `md:` / `lg:` / `xl:` /
  `2xl:` add to it. Tailwind v4 defaults: 40rem, 48rem, 64rem, 80rem, 96rem.
- **No horizontal page scroll at any width from 320 px up.** Tables and wide content
  scroll inside their own container (`overflow-x-auto` on a wrapper), never the page.
- **Use container queries (`@container`, `@md:`) for components that live in variable-width
  slots** — a card in a sidebar and in a main column should respond to its container, not
  the viewport.
- **Verify at every breakpoint and in dark mode** — the React folder's
  `development-process.md` Phase 6 rule applies unchanged: a fix checked only at the width
  you develop at is not verified.

---

## Accessibility floor (WCAG 2.2 AA)

Radix gives correct keyboard and ARIA behaviour for its primitives; it cannot fix what you
build around them.

- **Semantic elements first**: `<button>` for actions, `<a>`/`<Link>` for navigation,
  `<label htmlFor>` for every input, one `<h1>` per page and no skipped heading levels.
- **Every icon-only button has an accessible name** (`aria-label` or `sr-only` text).
  `lucide-react` icons are decorative — mark them `aria-hidden`.
- **Visible focus** on every interactive element — never `outline-none` without a
  `focus-visible:ring-*` replacement.
- **Contrast ≥ 4.5:1** for body text, 3:1 for large text and UI boundaries, in **both**
  themes.
- **Touch targets ≥ 24×24 CSS px** (2.2 AA); aim for 44 px on primary mobile actions.
- **Form errors** are announced (`aria-invalid`, `aria-describedby` pointing at the message)
  and do not rely on color alone.
- **Route changes**: the App Router announces page titles; give every page a unique
  `title` via metadata (`seo-and-metadata.md`).

---

## Loading states, skeletons and layout stability

Every part of a page that waits for data shows loading UI while it waits. What that UI is
depends on what is waiting:

| What is waiting | Loading UI | Where it lives |
| --- | --- | --- |
| A whole route segment, on navigation | `loading.tsx` | Next to `page.tsx`. A safety net, not the only boundary |
| One section of a page (a table, a chart, reviews) | `<Suspense fallback={<SectionSkeleton />}>` around the async Server Component | The skeleton is exported next to the component it stands in for |
| A client island reading a streamed promise (`use()`) or a `useSuspenseQuery` | The nearest `<Suspense>` fallback | As above |
| A client query refetching (filter or page change) | Keep the previous data on screen (`placeholderData: keepPreviousData`) and dim it. No skeleton | — |
| A mutation in progress | Pending state on the control (`useFormStatus`, or `useActionState`'s pending flag): a disabled button with a spinner inside | Never a page skeleton |
| An image | A reserved box plus `placeholder="blur"` or a solid colour | `next/image` (`performance.md`) |

- **A skeleton matches the final layout's size.** Same height rows, same card dimensions,
  same column count. A three-line skeleton replaced by a ten-row table moves everything
  below it — a CLS regression (`performance.md` owns the budget).
- **Build skeletons from the same layout primitives as the content:** the same grid, card,
  row height and column count, so the swap moves nothing. Export `OrdersTableSkeleton` from
  the same file or folder as `OrdersTable`, so a layout change updates both.
- **Prefer many section boundaries over one page spinner.** The parts of the page that are
  ready paint first. The hero and the page heading never wait behind a skeleton (LCP).
- **Refetches don't flash skeletons.** URL-driven updates (filters, pagination) run as
  transitions, and React keeps the current content on screen instead of re-showing a fallback
  it already replaced. Show progress by dimming instead: `useLinkStatus` for a link,
  `useTransition`'s `isPending` for a client update. Put a changing `key` on the `<Suspense>`
  only when the old content would mislead while the new loads.
- **Accessible:** the loading region has `aria-busy="true"` and one visually hidden
  "Loading <thing>…" status message. Shimmer uses `motion-safe:animate-pulse`, so
  reduced-motion users get a static block.
- **No artificial delays or minimum display times.** If a skeleton only flashes because the
  data is fast, that data probably belongs in the static shell: cache it
  (`rendering-and-caching.md`) instead of putting it behind a fallback.
- **Reserve space for anything that loads late**: images (width/height or `fill` with a
  sized parent), embeds, ads, banners, and cookie bars (overlay, not push).

---

## Motion

- **Animate `transform` and `opacity` only.** Animating `width`, `height`, `top`, `left`,
  `margin` or `box-shadow` triggers layout or paint on every frame — jank and INP cost.
- **Respect `prefers-reduced-motion`** — `motion-safe:` / `motion-reduce:` variants.
- **Keep animation libraries out of server-rendered sections.** A heavy animation library
  imported by a component high in the tree drags it into that route's bundle; isolate it in
  the leaf client component that animates, and load it with `next/dynamic` if it is below
  the fold. For route transitions, prefer the platform View Transitions API (React's
  `<ViewTransition>`, behind `experimental.viewTransition` in Next — check the installed
  version before relying on it) over a JS animation library.

---

## Icons and assets

- **`lucide-react`, imported per icon** (`import { Check } from 'lucide-react'`). Next
  optimizes this package's imports; do not import a whole icon set as an object.
- **SVG logos** as components or `next/image` — never a raster logo when a vector exists.
- **Images through `next/image`, fonts through `next/font`** — the rules are in
  `performance.md`.

---

## Checklist

- [ ] Components are Server Components unless they need interactivity; client islands are
      leaves, with static content passed as `children`.
- [ ] Navigation uses `<Link>`, not client `onClick` + `router.push`.
- [ ] All colors/radii/spacing come from tokens; no arbitrary hex values or dynamic class
      construction; every token has a dark value.
- [ ] shadcn components added via the CLI; primitives in `components/ui/` hold no feature
      logic.
- [ ] Dark mode via `next-themes` with `suppressHydrationWarning` on `<html>`; no
      theme-dependent markup on first render.
- [ ] Verified at every breakpoint from 320 px, in light and dark, with no horizontal page
      scroll.
- [ ] Semantic HTML, labelled inputs, named icon buttons, visible focus, AA contrast in
      both themes.
- [ ] Every section that waits for data has its own skeleton, built from the same layout
      primitives and matching the final dimensions; late-loading content has reserved space.
- [ ] Refetches keep the previous content (dimmed) instead of flashing a skeleton; mutations
      show pending state on the control, not a page skeleton.
- [ ] Loading regions announce themselves (`aria-busy`, a hidden status message), and their
      shimmer respects reduced motion.
- [ ] Motion uses `transform`/`opacity` only and respects reduced motion.
- [ ] The product's truncation policy was checked before any ellipsis was applied.
