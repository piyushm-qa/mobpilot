---
name: react-frontend-developer
description: Add or change a page, a reusable component, a form, an API-wrapper function, or client-side state wiring in the team's React-based frontend repos — SPAs, browser extensions, CMS-driven sites and admin panels. Use in a repo whose entry point is React and that has `react` in package.json. Do NOT use for pure backend/API work — that is the other folder's `nodejs-backend-developer` skill. Do NOT keep using these conventions once a repo turns out to run a different frontend framework entirely (Vue, Angular, Svelte, plain jQuery) — stop and say so instead of forcing a React shape onto it.
---

# React frontend developer

These frontends descend from a shared starting shape and have since diverged hard — state
management, data layer, UI library, and even app shape (SPA vs browser extension vs
CMS-driven site vs admin panel) all vary by repo. Detecting which variant you are in is
most of the job; the rest is matching what is already there.

## Do this first

0. **Read `development-process.md`** — the mandatory workflow: orient, scope, feasibility,
   R&D, implement, verify, security review, document. It is not advisory.
1. **Open the repo.** Its `package.json`, its `src/` layout, and a sibling of whatever you
   are about to write. There is no per-repo cheat sheet — these documents describe
   patterns, the repo is the authority on its own specifics.
2. **Read `variants.md`.** It lists every axis these repos differ on and how to detect
   which variant you are in. Do not skip it — several patterns that look universal hold in
   only one repo.
3. **Open a sibling page or component** of whatever you are about to create and copy its
   shape. That beats any general rule here.

These documents are not copied into the frontends — the repos are read-only source
material.

## Never assume these — detect them

| Axis | How to check |
| --- | --- |
| State management | Redux Toolkit vs Context API vs an Apollo cache used as the state store vs none of the three — check `package.json` and `src/` before assuming any of them |
| Data layer | REST wrapper functions in a services folder vs a GraphQL query/mutation/fragment layer |
| UI library | a component library (e.g. AntD) vs Tailwind-only vs something else entirely |
| Build tool | Create React App vs Vite vs Next vs Gatsby — affects how env vars and routing work |
| Language | TypeScript vs plain JavaScript — both exist across the fleet |
| App shape | plain SPA vs browser extension vs CMS-driven site with a block registry vs admin panel — changes what "a page" even means |
| Folder convention | strict per-module (`pages/<Module>/{shared,...}`) vs a flatter `src/components/` layout |
| Auth maturity | a Provider/Context/hook triad with route guards vs a raw `isLoggedIn = !!localStorage.token` with no guard at all |
| Prop typing | explicit typed props on every component vs untyped |
| Extension state authority | in a browser extension, the platform storage API is the real source of truth and an in-memory store is only a mirror — never assume a store slice persists on its own |
| Truncation policy | some products forbid an ellipsis anywhere and require wrapping/resizing/reflow instead; others accept truncate+tooltip — check per product, never assume either |

Full detection commands, and the "genuinely universal" section, are in `variants.md` — it
stays thin on purpose, this is more heterogeneous ground than the backend.

## Non-negotiables

- **Every prop is typed.** No bare `props` destructure, no implicit `any`. Match whichever
  typed-props shape the sibling component already uses.
- **Match the repo's folder convention exactly** — strict per-module or flat, whichever the
  sibling shows. Do not introduce the other shape into a repo that has already chosen one.
- **A store slice is for state that must survive across routes.** If a value only matters
  inside the component tree you are building, it is local state, not global state.
- **Never hardcode page content that bypasses a block registry**, where the repo has one. A
  CMS-driven page reads its content from the registry; a literal string in the page file is
  invisible to whoever edits that content next.
- **Never truncate a value without checking the product's stated truncation policy first.**
  See `variants.md` and `design-patterns.md` — some products forbid an ellipsis anywhere in
  the frontend, and clipping a value there is a defect, not a space-saving default.
- **Never weaken a route guard to unblock a demo.** Raise the conflict instead.

## Adding a page

Confirm the app shape and folder convention (`variants.md`) → scaffold the module folder →
compose the page from typed child components rather than one large file → wire the route →
register it in the CMS block registry or route-guard set if the app has one → verify at
every responsive breakpoint in a real or emulated browser, not just the diff.

## Adding a reusable component

Check the shared UI folder for something close enough to extend before writing a new one —
a near-duplicate component is a maintenance cost, not a shortcut. Typed props, one
responsibility per file, function components only. Match the naming split (component
folder vs file casing) the sibling files already use.

## Adding an API-wrapper function

REST repos: one function per endpoint, matching the existing request and error shape.
GraphQL repos: a query/mutation/fragment triad, not a copy-pasted duplicate of another
module's layer — see `state-management.md` for the risk that copying this layer wholesale
tends to ship a looser auth gate than the original.

## References

| File | When |
| --- | --- |
| `development-process.md` | First, always — the mandatory workflow |
| `variants.md` | Second — the axes and how to detect them |
| `senior-developer-role.md` | How to behave: verify live in a browser, feasibility, propose-don't-rewrite |
| `frontend-conventions.md` | Folder layout, component rules, the CMS block-registry pattern — the long reference |
| `design-patterns.md` | Before inventing structure — the auth shell, route guards, and the anti-patterns to avoid |
| `security.md` | Every change touching auth, tokens, or anything rendered from user input |
| `state-management.md` | Store-vs-local-state boundaries, the extension storage-authority rule, known race conditions |
| `auth-and-flows.md` | Building or debugging sign-in, sign-up, OTP, or password-reset UX |
| `auth-integration-role.md` | Adding or changing an auth provider or flow end to end |
| `forms-and-copy.md` | Writing or reviewing any placeholder, label, or in-field microcopy; a required marker; a field's length limit |
| `frontend-bugs.md` | Recurring bug patterns already seen and fixed once — check before re-deriving a fix |
| `mcp-servers.md` | Which MCP servers to use to verify in a real browser, and which are redundant |
