---
name: nextjs-ui-builder
description: Build or change UI in the team's Next.js App Router repos — pages, sections, and reusable components with Tailwind CSS v4 and shadcn/ui (Radix), server-first with only the interactive leaf as a client island, token-based colour, responsive at every breakpoint with no sideways scroll, WCAG 2.2 AA, CLS-safe loading skeletons, flash-free dark mode, and motion limited to transform/opacity with reduced-motion support. Use when adding or restyling a component, section, layout, form UI, table, dialog or skeleton in a Next.js repo. Do NOT use in a StyleSeed repo — use the `ui-*` skills (ui-component, ui-page, ui-review). Do NOT use for data, caching or action wiring — that is `nextjs-developer`. Do NOT use to introduce a second component library next to the one the repo already uses.
---

# Next.js UI builder

UI in a Next.js app has a cost the React SPA version does not: every component you mark
`'use client'` ships to every visitor and hydrates on their device. The craft here is building
UI that looks and behaves right **while keeping as much of it as possible on the server.**

## Do this first

1. **Read `development-process.md` and `ui-and-styling.md`.**
2. **Detect the UI stack** — do not assume shadcn:

| Axis | How to check |
| --- | --- |
| Tailwind version | `grep '"tailwindcss":' package.json`; v4 has `@import "tailwindcss"` + `@theme` in CSS, no `tailwind.config.js` required |
| shadcn/ui | `test -f components.json && cat components.json` — style, alias paths, `rsc: true` |
| Other component library | `grep -oE '"(@mui/material|antd|@chakra-ui/react|@mantine/core)"' package.json` — if present, it owns the surface; do not add shadcn next to it |
| StyleSeed | StyleSeed tokens/primitives present → stop, use the `ui-*` skills |
| Tokens | the CSS file with `@theme` / `:root` variables — the only source of colour |
| Dark mode | `grep '"next-themes"' package.json`; `class` vs `media` strategy |
| Icons | `grep -oE '"(lucide-react|@heroicons/react|react-icons)"' package.json` |
| Truncation policy | product decision — see the React frontend folder's `variants.md` |

3. **Open a sibling component** in `components/ui/` and one in a feature folder. Match naming,
   variant API (`cva`), `cn()` usage, and export style.

## Non-negotiables

- **Server Component by default.** A card, a list, a section, a heading — no directive. Add
  `'use client'` only to the leaf that owns state, an effect, an event handler or a browser API.
- **Interactive wrappers take server content as `children`**, so the content stays server-rendered.
- **Colour from tokens only** — `bg-primary`, `text-muted-foreground`, never a hex/`rgb()`/
  arbitrary `bg-[#...]`. A token missing? Propose adding it to the theme, don't inline it.
- **shadcn components are added with the CLI and then owned** — `npx shadcn@latest add <name>`.
  Edit the generated file in place for house variants; do not wrap it in a second abstraction,
  and do not hand-copy from the website.
- **Responsive at every breakpoint**, with no horizontal page scroll at any of them — phone
  (360), tablet (768), small laptop (1024), desktop (1280), wide (1536+).
- **WCAG 2.2 AA floor:** semantic element first (`button`, `a`, `label`, headings in order),
  visible focus, 4.5:1 text contrast in both themes, 24×24 px minimum target, every input
  labelled, errors announced. Radix handles focus traps and ARIA for dialogs/menus — do not
  rebuild those by hand.
- **No layout shift:** `next/image` with dimensions or `fill` + sized parent; skeletons with
  the final content's dimensions; `next/font` for every font.
- **Every raster image is `next/image`, and the hero is the only high-priority one:**
  `fetchPriority="high"` + `loading="eager"` (v16), a `sizes` matching its CSS width, a
  `quality` from `images.qualities`. Everything else stays lazy. Recipe and art direction:
  `performance.md`, "The hero image".
- **Motion animates `transform` and `opacity` only**, and respects `prefers-reduced-motion`
  (`motion-safe:` / `motion-reduce:` variants). No animating `width`, `height`, `top`, `left`,
  `filter: blur` on large areas.
- **Dark mode without a flash** — `next-themes` with `attribute="class"` and
  `suppressHydrationWarning` on `<html>`; never read `localStorage` in render.
- **Never truncate without checking the product's truncation policy.**

## Procedure

1. **Decide the split.** Run "Splitting a component into chunks" in
   `server-client-boundary.md`: split by runtime, then data, then load time. Try native HTML
   (`<details>`, `<form action>`) before a client island. Everything not marked interactive
   is server.
2. **Reuse first.** Search `components/ui/` and feature `_components/` for something close
   enough to extend with a variant.
3. **Add primitives via shadcn CLI** if missing; commit the generated file separately from the
   feature so review can tell generated code from authored code.
4. **Build the server shell**, then the client islands with serialisable props (no functions,
   class instances or Dates crossing the boundary unless the repo has a serialiser).
5. **Heavy client-only widgets** (charts, editors, maps) load with `next/dynamic` and a sized
   placeholder; `ssr: false` only from inside a client component and only when the widget
   cannot render on the server.
6. **Loading states:** one skeleton per section that waits for data, inside that section's
   `<Suspense>` (with `loading.tsx` as the route-level safety net). Build it from the same
   layout primitives as the content and export it next to the component. Refetches dim the
   old content instead of flashing a skeleton, and mutations show pending on the control
   (`ui-and-styling.md`).
7. **Verify** in a real browser: every breakpoint with no sideways scroll, both themes,
   keyboard-only walk (Tab, Shift+Tab, Enter, Escape), screen-reader names on controls, console
   clean of hydration warnings, Lighthouse CLS on the route.

Illustrative split — copy the structure:

```tsx
// _components/product-card.tsx — server
export function ProductCard({ product }: { product: ProductDto }) {
  return (
    <article className="rounded-lg border bg-card p-4">
      <h3 className="text-base font-semibold">{product.name}</h3>
      <p className="text-sm text-muted-foreground">{product.summary}</p>
      <AddToCartButton productId={product.id} />
    </article>
  );
}

// _components/add-to-cart-button.tsx — the only client code
'use client';
export function AddToCartButton({ productId }: { productId: string }) { /* useActionState … */ }
```

> **Trap:** marking a whole section `'use client'` because one child needs a click handler.
> Every sibling, every formatting helper and every icon in that section is now client JS —
> the fix is to move the directive down to the child, not to accept the cost.

> **Trap:** a skeleton that is 120 px tall replaced by content that is 340 px tall. The page
> shifts on every load and CLS fails on exactly the route that was given a loading state to
> feel faster.

## Load alongside

`shadcn`, `tailwind-patterns` (v4), `tailwind-design-system`, `radix-ui-design-system`,
`frontend-design` / `ui-ux-pro-max` for visual direction, `fixing-accessibility` or
`accesslint-audit` for a11y, `fixing-motion-performance` for animation, `baseline-ui` and
`web-design-guidelines` for review, `vercel-react-view-transitions` for route transitions.

## References

| File | When |
| --- | --- |
| `ui-and-styling.md` | The owner — tokens, shadcn rules, a11y, responsive, dark mode |
| `server-client-boundary.md` | The splitting procedure, island extraction, children slot, serialisable props |
| `performance.md` | CLS, the hero image, image quality/sizes, font loading, client JS budget |
| `waterfalls-and-rendering.md` | Re-render rules for client islands: state placement, contexts, keys |
| `project-structure.md` | `components/ui` vs feature `_components`, file naming |
| `state-management.md` | Where a UI component's state should live |
| `testing.md` | Component tests and browser verification |
| `nextjs-bugs.md` | Hydration and CLS bugs already catalogued |
