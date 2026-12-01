# Testing

What to test at which layer in a Next.js App Router repo, which tool owns each layer, and what
"verified" means before Phase 6 of `development-process.md` can be ticked. Read this before
adding a test, before claiming a change works, and before wiring anything into CI.

The core constraint: **async Server Components cannot be rendered by unit-test tooling** in a
supported way. That single fact reshapes the test pyramid. Logic is pushed into plain functions
that unit tests can reach, and anything that depends on the server/client boundary, streaming,
caching or hydration is verified in a real browser against a real build.

---

## The layers

| Layer | What it covers | Tool | Runs against |
| --- | --- | --- | --- |
| Unit | pure functions, zod schemas, formatters, reducers, DAL mapping logic | Vitest | source |
| Component | Client Components, synchronous Server Components | Vitest + React Testing Library (jsdom) | source |
| Server Action / Route Handler | input validation, authz branches, return shape, which tag is invalidated | Vitest, called as functions with `next/headers` / `next/cache` mocked | source |
| End-to-end | routing, auth redirects, streaming, caching after mutation, hydration, real forms | Playwright | `next build && next start` |
| Performance | Core Web Vitals lab scores, JS per route | Lighthouse CI, `next experimental-analyze` | production build |
| Accessibility | WCAG 2.2 AA floor | axe via Playwright (`@axe-core/playwright`) | production build |

**Detect what the repo already has before adding a tool** (`variants.md`). A repo on Jest stays
on Jest; adding Vitest next to it is a Phase 4 decision, not a drive-by.

---

## Unit and component tests

**Test behaviour through the DOM, not implementation.** Query by role and accessible name
(`getByRole('button', { name: 'Save' })`), interact with `user-event`, assert on what a user
would see. A test that asserts on a hook's internal state breaks on every refactor and catches
nothing a user would notice.

**Keep Client Components thin enough to test.** If a Client Component's logic is hard to reach
in a test, the logic is in the wrong place — extract it into a pure function or a hook and test
that (`server-client-boundary.md` explains why client islands should be small anyway).

**Mock at the network edge, not the module.** Use MSW for anything that calls `fetch` — the
same handlers serve unit tests and local development. Mocking the DAL module directly hides
mapping bugs between the backend's response shape and the props the UI receives.

**Async Server Components:** test the data function and the presentational pieces separately.
The async page that glues them is covered by E2E. Do not reach for experimental harnesses
that render RSC in jsdom unless the repo already uses one.

---

## Testing Server Actions and Route Handlers

A Server Action is an exported async function. Call it directly with a `FormData` or typed
input; mock the Next request APIs it touches.

```ts
// illustrative — Vitest
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: 'test-session' }) }) }));
vi.mock('next/cache', () => ({ updateTag: vi.fn(), revalidateTag: vi.fn(), refresh: vi.fn() }));

it('rejects a user who does not own the project', async () => {
  mockSession({ userId: 'u1' });
  mockBackend.projects.owner('p9', 'u2');
  const result = await archiveProject(initialState, formDataOf({ projectId: 'p9' }));
  expect(result).toEqual({ ok: false, error: 'FORBIDDEN' });
  expect(updateTag).not.toHaveBeenCalled();
});
```

Every action needs, at minimum:

- **unauthenticated** → rejected, no side effect;
- **authenticated, not authorized** (someone else's record) → rejected, no side effect;
- **invalid input** → field errors returned in the shape the form renders;
- **success** → the right tag/path invalidated, the minimal result returned.

`redirect()` and `notFound()` throw special errors — assert that the call throws, or mock them,
rather than expecting a return value. Route Handlers are tested the same way: construct a
`Request`, call the exported `GET`/`POST`, assert on the `Response`.

---

## End-to-end: the layer that catches Next.js bugs

**E2E runs against a production build, not `next dev`.** Dev mode renders everything
dynamically, skips the static shell, recompiles on demand, and shows a dev overlay for errors
that production swallows. Caching bugs, prerender errors and most hydration differences only
exist in `next build && next start`.

Cover per feature:

- the happy path, by role and accessible name;
- **the auth boundary** — signed-out user is redirected; a different user cannot reach the
  record by URL (`auth-and-security.md`);
- **read-your-own-writes** — after a mutation, the changed value is visible without a manual
  reload (catches missing `updateTag` / `revalidatePath`);
- **a stale-data check** for shared caches — user A's change is visible to user B within the
  cache lifetime the feature promises;
- **back/forward and refresh** on any page holding URL state;
- the reported breakpoint and theme for any UI bug fix.

**Fail on hydration and console errors.** Attach a listener that fails the test on
`console.error` and on uncaught page errors. A hydration mismatch is logged, not thrown; without
this hook it passes every E2E run.

```ts
// playwright fixture — illustrative
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(e.message));
// afterEach: expect(errors).toEqual([]);
```

**Seed and isolate data.** Each test creates what it needs through the backend's API or a seed
script and does not depend on order. Shared fixtures that a parallel test mutates are the
largest source of flaky E2E suites.

---

## Performance and accessibility in CI

**Lighthouse CI on the public routes of the production build**, mobile preset, with the budget
from `performance.md` as assertions (Performance ≥ 90, LCP, CLS, total JS). Run it three times
per URL and assert on the median — single runs are noisy enough to flake.

**JS-per-route check** — the budget is owned by `performance.md`. In v16, `next build` no longer
prints per-route First Load JS; use `next experimental-analyze` (Turbopack) or
`@next/bundle-analyzer` (webpack builds) and record the numbers in the PR for routes you touched.

**axe on every E2E page** at the moment a feature is in its main state (form visible, dialog
open). Zero serious/critical violations is the gate; the full a11y floor is in
`ui-and-styling.md`.

Lab numbers are a smoke test. The verdict on performance is field data after release
(`performance.md`).

---

## Static checks

| Check | Command (detect the repo's actual script) | Note |
| --- | --- | --- |
| Types | `tsc --noEmit` | `next build` also type-checks, but slower and later |
| Lint | `eslint .` (or `biome check`) | v16 removed `next lint`; `next build` no longer lints |
| Build | `next build` | catches prerender errors, missing `<Suspense>` around runtime data under `cacheComponents`, missing `default.tsx` for parallel slots |

`next build` is a test. A change that has only been exercised in `next dev` has not been
verified — say so in the report.

---

## What "verified" means

Phase 6 is satisfied only when the report can state each of these, or explicitly says which
was not done:

1. Types, lint and `next build` pass.
2. Relevant unit/component/action tests pass, and new behaviour has a test at the lowest layer
   that can reach it.
3. The change was exercised in a browser against a production build — clicked, filled,
   submitted — with zero console errors and zero hydration warnings.
4. Every breakpoint the change targets was checked with no sideways scroll.
5. For a mutation: read-your-own-writes was observed, not assumed.
6. For a performance-sensitive change: before/after numbers from the same tool and settings.

"Builds clean, not yet exercised in a browser" is an honest report. "Done" is not, until 3–6
are true.

---

## Checklist

- [ ] Detected the repo's existing test tools before adding any.
- [ ] Logic lives in functions a unit test can reach; async RSC glue is covered by E2E.
- [ ] Tests query by role/accessible name and mock the network with MSW, not internal modules.
- [ ] Each Server Action has unauthenticated, unauthorized, invalid-input and success tests.
- [ ] E2E runs against `next build && next start`, never only `next dev`.
- [ ] E2E fails on `console.error`, page errors and hydration warnings.
- [ ] Mutations have a read-your-own-writes E2E assertion.
- [ ] Lighthouse CI and axe run on touched public routes; JS-per-route numbers are in the PR.
- [ ] `tsc --noEmit`, ESLint/Biome and `next build` all pass.
- [ ] The report states what was verified in a browser and what was not.
