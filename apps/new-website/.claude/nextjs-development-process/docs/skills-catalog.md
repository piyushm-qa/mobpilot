# Skills catalog — community skills for Next.js and UI work

This folder ships four skills of its own (`nextjs-developer`, `nextjs-route-generator`,
`nextjs-performance-audit`, `nextjs-ui-builder` — see the README). Many more community skills
are installed on team machines that cover parts of the same ground: Next.js patterns, React
performance, Tailwind, shadcn/ui, accessibility, SEO, testing. This file says which to load
for what, what each one gets wrong for this team, and who wins when they disagree.

Read it when a task needs depth these docs deliberately leave out — a Tailwind v4 token
question, a WCAG audit, an animation that janks — or when a community skill has been loaded
and its advice conflicts with a rule here.

**Current state:** the list below was checked against `~/.claude/skills/` on one machine. Other
machines and other tools (Codex, Cursor, Gemini) have different sets. Confirm a skill exists
before telling a session to load it.

---

## Precedence — the one rule to remember

| Question | Authority |
| --- | --- |
| What shape does code take *in this repo* (names, folders, which libs) | the sibling file in the repo |
| What the rules are (boundary, caching, auth placement, budgets, verification) | these docs |
| How to do a technique well (a Tailwind pattern, an a11y fix, a memo rule) | the community skill |

**A community skill never overrides a non-negotiable here.** If a skill says "check auth in
middleware", "cache with `unstable_cache`", "put `'use client'` on the page", or "Redux for
global state", these docs win and the skill's advice is discarded for that point — not the
whole skill.

**Community skills are not version-pinned.** Most were written against Next 14 or 15. Before
copying an API from one, check it against the installed version's docs
(`node_modules/next/dist/docs/` on 16.2+, or Context7 — `mcp-servers.md`).

---

## Known stale skills

These were checked for pre-v16 APIs. Use them for structure and ideas; do not copy their
caching, middleware or request-API code.

| Skill | Stale content found | Use instead |
| --- | --- | --- |
| `nextjs-app-router-patterns` | single-argument `revalidateTag('x')` (TS error in v16), v14-era `fetch` `cache: 'force-cache'` / `'no-store'` as the caching model | `rendering-and-caching.md` — `'use cache'` + `cacheTag` + `updateTag` / `revalidateTag(tag, 'max')` |
| `senior-frontend` | `unstable_cache` (superseded by `'use cache'`), `middleware.ts` (renamed `proxy.ts` in v16), single-argument `revalidateTag` | `rendering-and-caching.md`, `routing-and-layouts.md` |

Any other skill describing itself as "Next.js 14+" (`react-nextjs-development`,
`nextjs-app-router-patterns`) should be assumed to predate Cache Components until checked.

---

## Next.js

| Skill | Load when | Watch out |
| --- | --- | --- |
| `nextjs-best-practices` | quick refresher on App Router principles (RSC default, data fetching, routing) | general; the rules here are more specific and win |
| `nextjs-app-router-patterns` | parallel/intercepting route examples, layout composition ideas | stale caching API (table above) |
| `react-nextjs-development` | scaffolding ideas for a new App Router + TS + Tailwind app | "14+" era; check every caching/request API |
| `nextjs-seo-indexing` | Search Console coverage errors, crawl budget, noindex audits | pair with `seo-and-metadata.md` for the Metadata API rules |
| `nextjs-supabase-auth` | **only** in a repo that uses Supabase Auth | the MERN default is the Express backend's auth — do not introduce Supabase |
| `senior-frontend` | bundle-analysis scripts, scaffolding helpers | stale APIs (table above); its scaffolder writes `middleware.ts` |

## Performance (the priority area)

| Skill | Load when | Watch out |
| --- | --- | --- |
| `react-best-practices` | **primary companion to `performance.md`.** Vercel-maintained rule set: `async-*` (waterfalls, parallel, Suspense boundaries), `bundle-*` (barrel imports, dynamic imports, deferring third parties), `server-*` (parallel fetching, `React.cache`, serialization, `after()`), `rendering-*`, `rerender-*`, `client-*`, `js-*` | `server-cache-lru` keeps an in-memory cache across requests — never for user-specific data, and per-instance only on multi-pod deploys (`deployment-and-config.md`). `client-swr-dedup` assumes SWR; the default here is Server Components, then TanStack Query |
| `react-component-performance` | one specific component is slow — diagnose re-renders, memo boundaries | check whether React Compiler is on (`variants.md`) before adding manual `memo`/`useMemo` |
| `web-performance-optimization` | broad Core Web Vitals work, caching headers, asset strategy | budgets come from `performance.md`, not the skill |
| `performance-profiling` | method: how to measure before and after | — |
| `vercel-optimize` | auditing a **deployed** Vercel app for cost and performance | Vercel-hosted repos only |
| `fixing-motion-performance` | animations stutter, scroll-linked effects jank | — |

## UI, styling and design system

| Skill | Load when | Watch out |
| --- | --- | --- |
| `shadcn` | adding/customizing shadcn/ui components, registry usage | components are copied into the repo and owned there — `ui-and-styling.md` ownership rules apply |
| `tailwind-patterns` | Tailwind v4 CSS-first config, container queries, token architecture | confirm the repo is on v4 (`variants.md`); v3 repos use `tailwind.config.*` |
| `tailwind-design-system` | building or extending tokens and component variants | v4-aware (`@theme`); still match the repo's existing token names |
| `radix-ui-design-system` | headless primitive composition, compound components | shadcn already wraps Radix — extend those wrappers before adding raw Radix |
| `composition-patterns` | compound components, slot/children patterns | pairs with the children-slot rule in `server-client-boundary.md` |
| `react-ui-patterns` | loading/error/empty state patterns | in App Router, loading = `loading.tsx` / `<Suspense>`, errors = `error.tsx` — not `isLoading` booleans by default |
| `frontend-design`, `ui-ux-pro-max`, `high-end-visual-design` | visual direction for a new page with no existing design | an existing design system or Figma file wins over the skill's taste |
| `baseline-ui`, `web-design-guidelines`, `ui-skills` | reviewing UI for typography scale, spacing, interaction-guideline compliance | — |
| `vercel-react-view-transitions` | route/element transitions with React View Transitions | respect `prefers-reduced-motion`; transitions must not delay LCP |
| `fixing-accessibility`, `accesslint-audit` | auditing or fixing WCAG 2.2 issues | the a11y floor is in `ui-and-styling.md`; these are how to reach it |

**StyleSeed skills** (`ui-component`, `ui-page`, `ui-review`, `ui-tokens`, `ui-a11y`, `ui-setup`,
`ui-pattern`) generate code against the StyleSeed/Toss design system. **Use them only in a
repo that already uses StyleSeed.** In a shadcn/Tailwind repo they introduce a second design
system's tokens and primitives — a wrong-shape change, not a style choice.

## State, data and validation

| Skill | Load when | Watch out |
| --- | --- | --- |
| `tanstack-query-expert` | client-side polling, infinite scroll, optimistic client cache — the cases `state-management.md` allows | not a replacement for fetching in Server Components |
| `zustand-store-ts` | a genuinely shared client store | the store must be created per request via a provider, never a module singleton read on the server (`state-management.md`) |
| `react-state-management` | comparing approaches | its Redux Toolkit guidance does not apply to new Next code here |
| `zod-validation-expert` | schemas for Server Actions, env, forms | — |

## SEO and metadata

| Skill | Load when |
| --- | --- |
| `fixing-metadata` | auditing titles, descriptions, canonical, OG/Twitter, favicons, JSON-LD |
| `schema-markup` | choosing and validating schema.org types |
| `seo-technical` | crawlability/indexability audit of a deployed site |

All of them must produce output through the Metadata API (`seo-and-metadata.md`), not hand-written tags.

## Testing and verification

| Skill | Load when | Watch out |
| --- | --- | --- |
| `playwright-skill`, `e2e-testing`, `webapp-testing` | writing or running E2E flows | run against `next build && next start` (`testing.md`) |
| `browse` (gstack headless browser) | quick live check of a page, screenshots, console | the team default for ad-hoc browsing on machines where it is installed |
| `qa`, `design-review` | structured QA or visual review of a finished feature | — |

## Deploy

| Skill | Load when |
| --- | --- |
| `deploy-to-vercel`, `vercel-deployment` | the repo deploys to Vercel and a deploy/preview is explicitly requested |

Self-hosted repos follow `deployment-and-config.md`; these two skills do not apply.

---

## How a session combines a skill with these docs

1. **Start from this folder.** `development-process.md`, then `variants.md` — detect the repo
   first. A skill loaded before detection applies its own assumptions to a repo it has not seen.
2. **Load a community skill for depth on one technique**, scoped to the task: `react-best-practices`
   for a waterfall, `fixing-accessibility` for a dialog, `tailwind-patterns` for a token.
3. **Filter its advice through the precedence table.** Discard any point that contradicts a
   non-negotiable here, and say so in the report ("skill X suggested Y; not applied because Z").
4. **Verify version-sensitive APIs** against the installed Next docs before writing them.
5. **If a skill is consistently right where these docs are silent or wrong**, propose a doc
   change (Phase 8 of `development-process.md`). Do not edit the community skill or these docs
   directly.

---

## Checklist

- [ ] Confirmed the skill is installed before referring to it.
- [ ] Ran `variants.md` detection before applying any skill's advice.
- [ ] Checked caching, middleware/proxy and request-API code from a skill against the installed
      Next version.
- [ ] Did not use StyleSeed `ui-*` skills outside a StyleSeed repo.
- [ ] Did not use `nextjs-supabase-auth`, Vercel skills, or `vercel-optimize` in repos that do
      not use those platforms.
- [ ] Reported any skill advice that was discarded and why.
- [ ] Proposed a doc change where a skill exposed a gap here.
