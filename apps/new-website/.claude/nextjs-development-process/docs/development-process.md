# Development process — mandatory for every AI session

This is the workflow. It is not advisory. Any AI session working in a Next.js repo follows
these phases in order and does not skip ahead because a task "looks small". A one-line
copy change and a new route go through the same eight phases, with less to say at each.

Most defects in AI-written Next.js code come from four places:

1. **A version assumption.** An API remembered from v13 or v14 gets used in a v16 repo, or
   the reverse.
2. **A misplaced boundary.** `'use client'` lands too high in the tree, or server-only code
   gets imported into the client.
3. **A caching decision nobody made on purpose.** Personalised data ends up in a shared
   cache, or a mutation never revalidates what it changed.
4. **A "verified" that only meant "it compiled".** Hydration errors, layout shift and a
   doubled bundle all pass `tsc`.

Phases 2, 5 and 6 exist to catch these.

---

## Phase 1 — Orient (never skip)

1. **Open the repo** and confirm the stack from `package.json`, `next.config.*`, and
   whether `app/`, `pages/` or both exist (at the root or under `src/`).
2. Read **`variants.md`** and **run the detection commands**. At minimum, detect the Next
   version, the router, whether `cacheComponents` is on, `proxy.ts` vs `middleware.ts`, the
   data source, the auth mechanism and the UI library. Don't infer any of them from the last
   repo you worked in.
3. **Read the docs for the installed version**, not your memory. On 16.2+ they ship at
   `node_modules/next/dist/docs/`. Otherwise use the docs MCP in `mcp-servers.md`.
4. Open a **sibling route segment**, not just a sibling file: its `page.tsx`, `layout.tsx`,
   `loading.tsx`/`error.tsx`, the data functions it calls, its Server Actions, and any client
   component it renders. The real boundary and caching pattern only show once the whole
   segment is open.

**If a document and the code disagree on shape, the code is right.** Say so and flag the
document. On a non-negotiable (see the README), the document is right and the code has a
bug, so flag that too.

## Phase 2 — Scope, including the rendering decision

State, before writing anything:

- what the change is, in one sentence
- which layers it touches: route segment, Server Component, client component, data access
  function, Server Action, Route Handler, proxy, config, styles, copy, tests
- what it deliberately does **not** touch
- **the three Next.js decisions**, each in a single line:

| Decision | Options | Owner doc |
| --- | --- | --- |
| Where does each new piece run? | Server Component (default) / client island / Server Action / Route Handler / proxy | `server-client-boundary.md` |
| How fresh must each piece of data be? | build-time static / cached + tagged / cached per user (private) / per request inside `<Suspense>` | `rendering-and-caching.md` |
| What does it cost the route? | JS added to the client bundle, new requests on the critical path, LCP element changed? | `performance.md` |

If you can't answer one of these, you aren't ready to write code. If the task is ambiguous,
ask. A wrong assumption costs more than a question.

## Phase 3 — Feasibility check against existing conventions

- **Is it already solved here?** Search for an existing data function, Server Action, UI
  primitive (`components/ui/`) or hook. Reuse beats reinvention.
- **Do the docs cover it?** If yes, follow them. If only partially, note the gap.
- **Is it genuinely new?** A new dependency, data layer, auth mechanism, caching strategy,
  rendering mode (turning on `cacheComponents`, adding a client data library, moving to
  edge), or deploy target needs R&D in Phase 4 before code.

**Never add a dependency without flagging it.** In a Next.js app every client-side
dependency is bundle weight shipped to every visitor of every route that imports it. State
its compressed size and which routes it lands on (`performance.md`).

## Phase 4 — R&D (only when Phase 3 says it is new)

1. Establish how the codebase solves the *nearest existing* problem.
2. Research options. Prefer what is already in `package.json`, then what the framework
   already provides (`next/image`, `next/font`, `next/script`, Server Actions, `'use cache'`)
   over anything new.
3. Write a short proposal covering the options, the recommendation, the trade-off, the
   blast radius, the **bundle and rendering impact**, and how to reverse it.
4. **Get approval before implementing.**
5. If it establishes a new convention, propose a documentation change (Phase 8).

## Phase 5 — Implement

Build in dependency order, server first:

```
data access fn (server-only) -> Server Component page/section -> Suspense/loading/error boundaries
  -> client island (only the interactive leaf) -> Server Action + zod schema + revalidation
  -> metadata -> navigation/links -> copy
```

Non-negotiable rules:

- **Server Components by default.** `'use client'` goes on the smallest interactive leaf,
  never on a layout, a page or a whole section "to make it work".
  See `server-client-boundary.md`.
- **Data is fetched on the server, in parallel, as close to where it renders as practical.**
  No `useEffect` fetch for data the server could have rendered. No sequential `await`s for
  independent data. See `data-fetching-and-mutations.md`.
- **Every cache is a decision.** Data that varies per user is never cached in a shared
  scope. Every mutation names what it revalidates. See `rendering-and-caching.md`.
- **Every Server Action authenticates and authorizes inside itself.** A Server Action is a
  public HTTP endpoint. See `auth-and-security.md`.
- **Use the framework's primitives**: `next/image`, `next/font`, `next/link`,
  `next/script`. Don't use raw `<img>`, CSS `@import` of web fonts, or `<script>` tags.
  See `performance.md`.
- Copy the **sibling segment's** shape: naming, file split, data-function style.
- Apply `auth-and-security.md` as you write, not afterwards.

## Phase 6 — Verify (before claiming anything works)

A clean `tsc` proves the types line up. It says nothing about hydration, the bundle, the
cache, or how the page behaves at 360 px wide. In order:

1. **Type check, lint and build.** Run `tsc --noEmit`, then the repo's ESLint or Biome
   script (`next lint` no longer exists in v16), then `next build`. The build is where
   Next.js reports a dynamic API outside `<Suspense>` under Cache Components, a missing
   `default.tsx`, or a server-only import pulled into the client. Read the route summary it
   prints (static ○, dynamic ƒ, partial prerender ◐) and **confirm every route you touched
   rendered in the mode you decided on in Phase 2.**
2. **Run the tests** (`testing.md`).
3. **Load it in a real or emulated browser and interact with it.** Click, submit, open,
   navigate away and back. Run `next start` on the production build for anything involving
   caching or performance, because `next dev` doesn't cache like production and doesn't
   bundle like production.
4. **Read the console and the terminal.** A hydration warning is a bug, not noise. So is a
   server-side error that the error boundary turned into a pretty fallback.
5. **Check the boundary and the bundle.** Does the change add `'use client'`? Where? What
   did it add to the route's client JavaScript (`next experimental-analyze`, or the
   analyzer the repo already uses)? Is it inside the budget in `performance.md`?
6. **Check caching behaviour.** After a mutation, does the change show up for the user who
   made it? Does it stay hidden from a second user who shouldn't see it? Test with two
   sessions for anything personalised.
7. **Check every responsive breakpoint** (phone, tablet, small laptop, desktop, wide) with
   no sideways scroll, and in the language and theme a bug was reported in.
8. **Check the performance budget** for any route whose LCP element, bundle or critical
   requests changed: Lighthouse mobile on the production build at minimum. See
   `performance.md` for the method.

> **Trap:** verifying a caching or performance change on `next dev`. The dev server
> re-renders on every request, doesn't apply the production cache, and serves unminified,
> unsplit bundles. A page that looks fresh in dev can be stale in production, and a bundle
> that looks fine in dev can double after minification and chunking. Anything touching cache
> or performance is verified on `next build && next start`.

**Never report work as complete on the strength of a successful compile.** If you could not
exercise a breakpoint, a second session, or a production build, say exactly that: "verified
on the production build at desktop and phone, not yet at tablet; second-session cache check
not done".

## Phase 7 — Security review (mandatory, every change)

Walk the checklist in **`auth-and-security.md`**. At minimum:

- Does every new or changed Server Action and Route Handler check the session **and** the
  caller's permission on the specific record, inside the function?
- Does anything that reads `cookies()`, a session or per-user data sit inside a shared
  `'use cache'` scope, `unstable_cache` (v15), or a statically rendered route?
- Did any secret, token or server-only module reach a client component? Check
  `NEXT_PUBLIC_*` additions, props passed across the boundary, and missing `server-only`
  guards.
- Is any auth decision made only in `proxy.ts`/`middleware.ts` or only in a layout? Neither
  is an auth boundary.
- Are `next`, `react` and `react-dom` on versions patched against the published advisories
  (`auth-and-security.md` lists the ones that matter)?

State the outcome. "Security review: no new surface, existing gates unchanged" is a valid
outcome. Silence is not.

## Phase 8 — Document what changed

- A new convention, pattern or corrected claim → **propose** an edit to these docs.
- Repo-specific facts (a new env var, a new cache tag, a new route) → the repo's own code
  and comments, in the house style. Not into these documents.
- Changed docs here → copy out to the destinations in this folder's README (there is no
  sync script).

**Canonical docs and skills are proposal-only for an AI session.** A wrong rule in a skill
silently becomes the rule for every repo and every future session. That is far more
expensive than a wrong line of code.

---

## Standing rules

**Evidence.** Never quote a file you have not diffed against. Never give a count you have
not counted. Never claim a performance improvement without before and after numbers taken
with the same method.

**Scope.** Do what was asked. No opportunistic refactors, no drive-by `'use client'`
removals in files you weren't asked to touch. Raise those separately.

**Git.** Don't commit or push unless explicitly asked. Never `--no-verify`. Run
`git status` before anything that could discard work.

**Comments.** Comment the **why**: why a component is a client component, why a scope is
cached for this long, why a route must stay dynamic. Those three are the decisions the next
reader can't recover from the code alone.

**Reporting.** Say what you changed, what you verified and how, and what you did **not**
verify. Unverified work reported as done is the most expensive failure mode in this process.

---

- [ ] Detected version, router, `cacheComponents`, proxy/middleware, data source, auth and UI library before writing.
- [ ] Read the docs for the installed Next.js version, not memory.
- [ ] Opened a whole sibling route segment, not just one file.
- [ ] Stated the three decisions (where it runs, how fresh, what it costs) before writing.
- [ ] Flagged any new dependency with its bundle cost; got approval for anything genuinely new.
- [ ] `'use client'` only on interactive leaves; data fetched on the server, in parallel.
- [ ] Every mutation revalidates what it changed; no per-user data in a shared cache.
- [ ] Type check, lint and build clean; touched routes render in the intended mode.
- [ ] Interacted with it on a production build in a browser; console and terminal clean.
- [ ] Checked the route's client JS and Core Web Vitals against `performance.md`.
- [ ] Checked every breakpoint with no sideways scroll; second-session cache check for personalised data.
- [ ] Walked the security checklist and stated the outcome.
- [ ] Proposed doc changes rather than editing canonical docs.
