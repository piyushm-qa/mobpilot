# Variants — detect before you write

Backend's repos share one in-house Express template with real but bounded divergence.
These frontend repos do not share that luxury: a single-page app, a browser extension, a
CMS-driven site and an admin panel do not agree on a build tool, a folder convention, or
even what "the app boots" means. The folder skeleton is **not** shared here.

This file is the scoping anchor: every axis these repos diverge on, how to **detect**
which variant you are in, and what that choice implies. Read it before applying anything
from `frontend-conventions.md` or `design-patterns.md`.

**The rule: never assume an axis. Detect it, or open a sibling file and copy that.**

**The detection commands below are authoritative.** Nothing here records which repo is
which, by design — run the check in the repo you are actually in.

---

> **Scope warning.** Frontend stacks in scope are more heterogeneous than backend's.
> Backend's `variants.md` can lean on one shared template with divergence at the edges;
> this file cannot assume even a shared entry point, router, or state shape. Treat every
> axis below as unverified until its detection command has actually run in the repo you
> are in — a habit that matters more here than anywhere else in this documentation set.

## Quick detection

Run from the repo root. One pass, answers most axes:

```bash
# build tool
grep -oE '"(react-scripts|vite|next|gatsby)": *"[^"]*"' package.json
# state management + data layer
grep -oE '"(@reduxjs/toolkit|redux|@apollo/client|graphql|axios)": *"[^"]*"' package.json
# UI library
grep -oE '"(antd|@mui/material|@chakra-ui/react|tailwindcss)": *"[^"]*"' package.json
# language
test -f tsconfig.json && echo "TypeScript configured" || echo "no tsconfig — check .jsx"
# app shape signals
ls public/manifest.json next.config.js gatsby-config.js 2>/dev/null
# folder convention
ls -d src/pages/*/  2>/dev/null | head -3; ls src/components 2>/dev/null | wc -l
```

---

## The axes

### State management

**Detect:** the quick-detection block above, then confirm with
`grep -rl "createSlice\|configureStore" src | head`.

| Variant | Shape | Implication |
| --- | --- | --- |
| Redux Toolkit | `services/Store/<Slice>/{action,slice}.ts`, `configureStore` | Only state that must survive a route change belongs here — see `state-management.md` |
| Context API | `contexts/` or `providers/`, `useContext` hooks | No dedicated store folder; state is colocated with the provider that owns it |
| Apollo cache-as-state | `useQuery`/reactive vars read straight from the Apollo cache | Server data and UI state are not separated the way a Redux repo separates them |
| None | Local `useState`/prop-drilling only | Do not introduce Redux for one page's worth of state |

A repo can combine these — Apollo for server data, Context for session. Detect both
before assuming one excludes the other.

### Data layer

**Detect:** `grep -oE '"(graphql|@apollo/client|axios)": *"[^"]*"' package.json`, then
`ls src/Graphql 2>/dev/null || ls src/services/Apis 2>/dev/null`.

| Variant | Shape | Notes |
| --- | --- | --- |
| REST wrapper functions | `services/Apis/<domain>.ts`, one function per endpoint | Endpoint-name drift against the backend is a real recurring bug — see `frontend-bugs.md` |
| GraphQL | `Graphql/{queries,mutations,fragments}/` | Two repos independently maintaining this layer is a documented risk — see `state-management.md` |

### UI library

**Detect:** `grep -oE '"(antd|@mui/material|@chakra-ui/react|tailwindcss)": *"[^"]*"' package.json`.

| Variant | Notes |
| --- | --- |
| AntD (or another component library) | Its theming/token system owns styling; do not hand-roll a competing pattern next to it |
| Tailwind-only | No component library; styling lives in utility class strings |
| Other | Check before assuming AntD or Tailwind conventions apply |

A repo can carry Tailwind for one-off layout inside a component-library-first codebase —
detect which one owns a given surface before writing to it.

### Build tool

**Detect:** `grep -oE '"(react-scripts|vite|next|gatsby)": *"[^"]*"' package.json`. A repo
with none of these but a hand-written `webpack.config.js` is a bespoke setup — read it
directly rather than guessing.

| Variant | Implication |
| --- | --- |
| CRA (`react-scripts`) | Frozen tooling; env vars are `process.env.REACT_APP_*` |
| Vite | Env vars are `import.meta.env.VITE_*` |
| Next | File-based routing, SSR/SSG in play; env vars split `NEXT_PUBLIC_*` vs server-only |
| Gatsby | Build-time GraphQL data layer, plugin-driven, CMS-fed content |

### Language

**Detect:** `test -f tsconfig.json && echo TS || echo JS`, then confirm the split is not
partial: `find src -name "*.ts" -o -name "*.tsx" | wc -l` against
`find src -name "*.js" -o -name "*.jsx" | wc -l`. A `tsconfig.json` with a majority of
`.jsx` files is a migration in progress, not a finished TypeScript repo.

### App shape

**Detect:** no single file settles this — check the combination.

| Signal | Shape |
| --- | --- |
| `public/manifest.json` | Browser extension |
| `next.config.js` or `gatsby-config.js` | CMS-driven / SSR site |
| Single `src/App.tsx` mounting a client-side router, none of the above | SPA |
| Dense-grid/bulk-action pages, a permissions-gated route set, none of the above | Admin panel |

Establish this before any other axis: an extension has no full-page reload and a hard
storage boundary (see Extension-specific state authority below); a CMS-driven site has a
content block registry (see `frontend-conventions.md`); an admin panel's forms carry
their own copy rules (see `forms-and-copy.md`).

### Folder convention

**Detect:** `ls -d src/pages/*/ 2>/dev/null | head -3` — look inside one for
`shared`/sub-folders — versus `ls src/components 2>/dev/null | wc -l` for a flat count.

| Variant | Shape |
| --- | --- |
| Strict per-module | `pages/<Module>/{shared, ...}` + `components/UI/` + `services/Apis/` + `services/Store/<Slice>/{action,slice}` + `hooks/`/`utils/`/`constants/` |
| Flat | Everything under `src/components/`, no per-module split |

Match what is on disk. Introducing the strict layout into a flat repo mid-feature leaves
two conventions half-applied — worse than either alone.

### Auth maturity

**Detect:** `grep -rl "AuthProvider\|AuthContext" src | head`, and separately
`grep -rn "isLoggedIn = !!localStorage" src`.

| Variant | Shape | Implication |
| --- | --- | --- |
| Mature | Provider/Context/hook triad + route guards | The target shape — see `design-patterns.md` for the portable architecture |
| Raw | `isLoggedIn = !!localStorage.token` checked ad hoc at call sites, no refresh | Do not extend this pattern; flag it rather than adding a third call site that reads the flag |

### Prop typing

**Detect:** `grep -rln "React.FC<\|: FC<" src | wc -l` against the total component file
count, plus whether `tsconfig.json` has `"strict": true`.

| Variant | Shape |
| --- | --- |
| Explicit | `FC<Props>` or a named prop interface per component |
| Untyped | Props destructured with no interface, or typed `any` |

A repo with `strict: true` but untyped component props is aspirational, not enforced —
don't cite the tsconfig flag as proof the whole surface is typed.

### Extension-specific state authority

Only applies once App shape above has confirmed a browser extension. **Detect:**
`grep -rn "chrome.storage\|browser.storage" src | head`.

| Variant | Shape | Implication |
| --- | --- | --- |
| Platform storage API | `chrome.storage.local`/`.sync` is the real source of truth | Survives popup close and service-worker restart; an in-memory store is a mirror of it, never the other way round |
| In-memory store only | Redux/Context holds state with no storage-API backing | State is lost on every popup close or worker restart — confirm this is intended before building on it |

Where both exist, the store must hydrate **from** platform storage on boot and write
**through** to it on change — see `state-management.md` for the failure mode when that
sync is missing.

### Text-truncation policy

**Detect:** this one is not a dependency check — it is a product decision, and the code
already in the repo does not prove the policy, only its current habit. Run
`grep -rn "text-overflow: *ellipsis\|line-clamp\|truncate(" src` to see what the repo
does *today*, then confirm the *intended* policy against the product spec or the person
who owns it before touching anything the grep finds.

| Variant | Rule |
| --- | --- |
| No truncation allowed | No label, button, or filter value may ever render clipped with an ellipsis. Full text is shown via wrapping, resizing, or a layout change instead |
| Truncate + tooltip (default) | Ellipsis is acceptable with an accessible full-value tooltip on hover/focus |

This is a **confirmed, real requirement on at least one product in scope**, not a
hypothetical. Applying the truncate-and-tooltip default without checking is the exact
`> **Trap:**` flagged in `design-patterns.md`; the fix-up entries live at the top of
`frontend-bugs.md`'s truncation section. This axis has already been gotten wrong once.

---

## Genuinely universal — treat cautiously

> **Scope warning.** This list was not verified against every app shape the way
> backend's equivalent was verified against its four core repos. Extension and
> CMS-driven repos in particular were spot-checked, not audited line by line. Confirm
> before relying on anything here as settled fact rather than a starting assumption.

- **React** is the framework across every repo in scope — no other framework has been
  seen. This says nothing about *how* a given repo assembles it; see every axis above.
- **Function components are the default.** A class component, if you find one, is legacy
  or worth a question before you extend it, not a pattern to match.
- **`package.json` is where every axis above starts.** An absent field is itself the
  answer — don't borrow a variant from a neighboring repo instead of checking this one.

Axes above come from the repos actually read while building this documentation set. Given
how little these stacks share to begin with, an absolute here is more likely to break the
moment a new app shape enters scope than anything in backend's `variants.md` — that file
at least shares one template across its family; this one does not. **Verify before
relying on a count or an absolute.** Where this document and the repo disagree, the repo
is right.
