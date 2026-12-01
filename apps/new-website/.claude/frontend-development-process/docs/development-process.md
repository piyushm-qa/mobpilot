# Development process — mandatory for every AI session

This is the workflow. It is not advisory. Any AI session working in these frontend repos follows these phases in order, and does not skip ahead because a task "looks small" — a one-line style change and a new page follow the same eight phases, just with less to say at each one.

Most defects in AI-written frontend code come from one of three things: assuming a convention that holds in a different repo, claiming a screen was checked when it was only compiled, or calling a fix verified after looking at it once, at one width, in one language. Phase 6 exists specifically to catch that last one.

---

## Phase 1 — Orient (never skip)

1. **Open the repo** and confirm its stack from `package.json` and `src/`.
2. Read **`variants.md`** and **detect** the axes that affect your task — state management, data layer, UI library, build tool, language, folder convention. Run the detection commands; do not infer from a different repo you happened to work in last.
3. Open a **sibling component**, not just a sibling file. A component here is rarely one file — it is a folder: the component, its hook, its slice, its styles, its typed props. Guessing the rest from only the entry file gets the shape wrong — the real state pattern and prop-typing convention only show once the whole component is open.

**If a document and the code disagree, the code is right.** Say so out loud and flag the document for correction rather than following it.

## Phase 2 — Scope

State, before writing anything:

- what the change is, in one sentence
- which layers it touches (component / hook / store slice / API or query call / route / styles / copy / tests)
- what it deliberately does **not** touch

If the task is ambiguous, ask. A wrong assumption costs more than a question.

## Phase 3 — Feasibility check against existing conventions

Before implementing anything that feels new, answer:

- **Is this already solved here?** Search for an existing component, hook or utility. Reuse beats reinvention.
- **Does the current documentation cover it?** If yes, follow it. If *partially* covered, note the gap.
- **Is this genuinely new?** A new state-management approach, UI library, build tool or architectural pattern needs R&D (Phase 4) before code.

**Never introduce a new dependency, library or architectural pattern without flagging it first.** Adding a package is a maintenance tail, and on the frontend it is also bundle-size and load-time cost that ships to every visitor.

## Phase 4 — R&D (only when Phase 3 says it is new)

1. Establish how the codebase solves the *nearest existing* problem.
2. Research options. Prefer what is already in `package.json` over anything new.
3. Write a short proposal: the options, the recommendation, the trade-off, the blast radius.
4. **Get approval before implementing.** Then implement the approved option.
5. If it establishes a new convention, propose a documentation change (Phase 8).

## Phase 5 — Implement

Follow the layer contract in `frontend-conventions.md`, in dependency order:

```
component -> hook -> api/query call -> store slice (only if state must survive route) -> route registration -> copy
```

Rules that are not negotiable:

- Copy the **sibling component's** shape — naming, prop typing, export style, state pattern.
- Reach for a pattern from `design-patterns.md` rather than inventing structure.
- Apply the security checklist in `security.md` as you write, not afterwards.
- **Never hardcode page content that belongs in a block registry.** See `frontend-conventions.md`.

## Phase 6 — Verify (before claiming anything works)

This phase runs longer here than its backend equivalent, deliberately. A clean type-check proves nothing about hydration, a hover state, a breakpoint, or a string that only renders once a user switches language or theme.

In order:

1. **Type check / build.** `tsc --noEmit` or the project's build script.
2. **Run the tests** if the repo has them.
3. **Load the page or component in a real or emulated browser, and actually interact with it.** Click the control, fill the field, open the modal — do not read the JSX and infer that it works.
4. **Read the console.** A warning or a swallowed error there is signal, not noise to ignore because the screen looks right.
5. **Check every responsive breakpoint** — phone, tablet, small laptop, desktop, wide desktop — with **no sideways scroll at any of them.** Checking only the width you develop at is a different check wearing the same screenshot.
6. **Check in the actual language and theme a bug was reported in**, not only the default. A string that fits the default language can overflow another; a dark-mode contrast bug does not exist in light mode at all.

> **Live bug — do not copy this:** a phone-reported bug — a button overlapping its own label — was "fixed" by wrapping the pair in a wrapping container, then verified by reloading at the default desktop width, where the two elements had never been anywhere near touching. The fix constrained the wrong parent's width; on an actual phone the elements still overlapped. It shipped a second time because verification used the screen the developer already had open, not the screen the bug was reported on.

> **Live bug — do not copy this:** a list screen was marked finished after one look at a laptop-width window. At a narrower width nobody had opened it at, an action column pushed past the viewport edge, producing a permanent horizontal scrollbar that clipped the last column outright. "Finished" had only ever meant finished at the one width it was built at.

Both bugs pass steps 1–3 without difficulty; only steps 5 and 6 catch them, which is why those two are not optional add-ons.

**Never report work as complete on the strength of a successful compile.** If you could not exercise a breakpoint, a language, or a theme, say exactly that — "checked at desktop and phone, not yet at tablet" — rather than implying full coverage.

## Phase 7 — Security review (mandatory, every change)

Walk the checklist in **`security.md`**. At minimum, for any change touching auth state, a stored token, or a fetched document:

- Does any token or credential end up in `localStorage`, a cookie without the right flags, or a `console.log` shipped to production?
- Is a sensitive document or record reachable by a guessed or shared URL, with no auth check behind it?
- Does the frontend call an endpoint whose name or shape has drifted from what the backend actually exposes?
- Is a validation rule present on one entry point for a field but missing on another, for the same field?

State the outcome. "Security review: no new surface, existing gates unchanged" is a valid outcome; silence is not.

## Phase 8 — Document what changed

- A new convention, a new pattern, or a corrected claim → **propose** an edit to the canonical docs.
- Repo-specific facts (a new env var, a new module, a new trap) → the repo's own code and comments, in the house style. Not into these documents.
- Shared conventions → `docs/` in the canonical folder, then copy out to the destinations listed in that folder's README (there is no sync script).

**Canonical docs and skills are proposal-only for an AI session.** Research it, verify it, write the proposed change — a human approves before it propagates. A wrong rule in a skill silently becomes the rule for every repo and every future session, far more expensive than a wrong line of code.

---

## Standing rules

**Evidence.** Never state a verbatim quote you have not diffed against the file. Never give a count you have not counted. If confidence is lower than the sentence implies, lower the sentence.

**Scope.** Do what was asked. No opportunistic refactors, no drive-by reformatting, no "while I was in there". Raise it separately.

**Git.** Do not commit or push unless explicitly asked. Never `--no-verify`. Run `git status` before anything that could discard work.

**Comments.** This codebase comments the **why** — the constraint, the bug that motivated the code, the thing that would surprise a reader. Match that; do not add comments restating what the code does.

**Reporting.** Say what you changed, what you verified, and what you did **not** verify. Unverified work reported as done — at one width, in one language — is the most expensive failure mode in this process.

---

- [ ] Opened a sibling component, not just a sibling file, before writing anything.
- [ ] Scoped the change in one sentence before touching code.
- [ ] Checked feasibility against existing conventions before treating anything as new.
- [ ] Got approval before implementing an R&D proposal.
- [ ] Followed the layer contract and an existing design pattern, not an invented one.
- [ ] Type-checked, tested, and interacted with the result in a real or emulated browser.
- [ ] Checked every responsive breakpoint with no sideways scroll at any of them.
- [ ] Checked in the language or theme the bug was actually reported in.
- [ ] Walked the security checklist and stated the outcome.
- [ ] Proposed a doc change for any new convention, rather than asserting one silently.
