---
name: frontend-module-generator
description: Scaffold a new page/module for the in-house React frontends — page folder, state layer, API-wrapper function and route registration, following the established per-module convention. Use when adding a new page or feature module to a repo that already has a `pages/<Module>/` + `services/` layout. Do NOT use before detecting the state-management variant via `variants.md` first — unlike the backend's near-universal ORM shape, this generator has no default state layer, and scaffolding a Redux slice into a Context-based repo is a wrong-shape bug, not a style nit. Do NOT use on a repo with a flat `src/components/` convention — the per-module shape this generator scaffolds does not apply there.
---

# Frontend module generator

A new page means four artifacts that must agree with each other, plus one you generate
conditionally. Generate them in order — and, unlike the backend generator, **detect the
state-management variant before writing a single file.**

## Critical difference from `sequelize-db-generator`

The backend generator can assume Sequelize because these backends share one ORM almost
universally. Frontend state management does not converge the same way: one repo is Redux
Toolkit, another is plain Context, another drives state off a GraphQL cache via a
factory-generated thunk. **There is no default here.** Skipping detection and reaching for
whichever shape you last wrote produces a page whose state layer doesn't match the rest of
the app — a Redux slice sitting alone in a codebase that has no Redux store to add it to.

## Do this first

1. **Open the repo** — `package.json`, `src/pages/`, and a sibling module folder.
2. **Read `variants.md`** and detect the state-management variant before generating
   anything. This is the one step this generator cannot skip.
3. **Open a sibling page folder and its state layer** and copy the shape exactly.

## Detect before generating

| Question | How to check |
| --- | --- |
| State-management variant | `grep '"@reduxjs/toolkit"' package.json` plus `ls src/services/Store`, vs `grep -rl 'createContext' src/pages \| wc -l`, vs a GraphQL factory-thunk (`grep -rl 'createAsyncThunk' src/Graphql`) |
| Data layer | `ls src/Graphql` (GraphQL) vs `ls src/services/Apis` (REST wrapper functions) |
| Folder convention | `ls src/pages/<AnyModule>` — strict per-module (own `shared/`, own state slice) vs a flat `src/components/` repo, where this generator does not apply |
| Route registration shape | `grep -rl 'createBrowserRouter\|<Route' src` — a central route array vs file-based routing |

## Generation order

| # | Artifact | Path | Notes |
| --- | --- | --- | --- |
| 1 | Page folder | `pages/<Module>/` | Mirror the sibling's internal shape — `shared/`, an index page, any sub-views |
| 2 | State layer | per detected variant | A Redux Toolkit slice (`services/Store/<Slice>/{slice,action}`), **or** a Context/Provider/hook triad co-located with the page, **or** a GraphQL factory-generated thunk — whichever `variants.md` detected, never assumed |
| 3 | API-wrapper function | `services/Apis/<module>` | One named function per endpoint the page calls — the thing that stops a component calling the raw request layer directly |
| 4 | Route registration | the repo's route table | Not optional — see the Trap below |
| 5 | *Optional* — extract shared UI primitives | `components/UI/` | Only if the new page would otherwise grow past a reasonable line count |

> **Trap:** a full page built and reviewed, but never added to the route table, ships as
> dead code that the next developer assumes is live. This exact shape is a named
> anti-pattern in `design-patterns.md` — treat route registration as step 4, not an
> afterthought once the page "looks done."

Step 5 is a callout, not a rule: if the new page's markup is heading toward the size of the
god-component anti-pattern documented in `design-patterns.md`, pull the repeated pieces
into a shared primitive before the page gets there, not after.

## Recipe: the auth split-hero shell + page set

Scaffolding the sign-in / sign-up / OTP / forgot-password / reset-password set is a named
case of the generation order above, not a separate flow. Generate each page as a child of
the split-hero shell — the canonical `title`/`subtitle`/`children`/`footer` pattern already
documented in `design-patterns.md` — rather than re-describing or re-deriving the shell
here. Each page still goes through steps 2–4 individually: its own state-layer
slice/provider/thunk per the detected variant, its own API-wrapper call, and its own route
entry. Do not hand-copy an existing project's shell component to bootstrap this — that is
exactly the copy-drift `design-patterns.md`'s Trap on this shell warns about.

## Hard rules

- **Detect the state-management variant before generating the state layer.** Guessing from
  whichever repo you worked in last is how a Redux slice ends up in a Context codebase.
- **One API-wrapper function per endpoint the page calls.** A component importing the raw
  request layer directly bypasses the one seam this generator is supposed to guarantee.
- **Route registration is part of the generation, not a follow-up step.** An unregistered
  page is the same dead-code shape as a component nobody imports.
- **Do not invent a state-management approach the repo doesn't already use.** If none of
  the detected variants fit, that is a Phase 4 R&D decision, not something this generator
  resolves on its own.

## References

| File | When |
| --- | --- |
| `references/development-process.md` | **First, always** — the mandatory workflow |
| `references/variants.md` | **Second** — detect the state-management variant before anything else |
| `references/frontend-conventions.md` | The per-module folder shape this generator scaffolds |
| `references/design-patterns.md` | The split-hero shell, the factory-thunk pattern, and the god-component anti-pattern |
| `references/state-management.md` | The Redux-cross-route-only rule and the variant-specific bugs to avoid reintroducing |
| `references/security.md` | Anything the new page reads or submits that touches auth or session data |
