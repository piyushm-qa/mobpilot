# Development process — mandatory for every AI session

This is the workflow. It is not advisory. Any AI session working in these backends
follows these phases in order, and does not skip ahead because a task "looks small".

Most defects in AI-written code here come from one of three things: assuming a
convention that holds in a different repo, claiming code was copied when it was
reconstructed, or reporting work as done without running it. The phases below exist to
catch exactly those.

---

## Phase 1 — Orient (never skip)

1. **Open the repo** and confirm its stack from `package.json` and `src/`.
2. Read **`variants.md`** and **detect** the axes that affect your task. Run the
   detection commands; do not infer from another repo.
3. Open a **sibling file** of whatever you are about to create. That file, not any
   document, is the authority on shape.

**If a document and the code disagree, the code is right.** Say so out loud and flag the
document for correction rather than following it.

## Phase 2 — Scope

State, before writing anything:

- what the change is, in one sentence
- which layers it touches (route / validation / controller / service / repository /
  model / migration / seeder / queue / docs)
- what it deliberately does **not** touch

If the task is ambiguous, ask. A wrong assumption costs more than a question.

## Phase 3 — Feasibility check against existing conventions

Before implementing anything that feels new, answer:

- **Is this already solved here?** Search for an existing helper, service or pattern.
  Reuse beats reinvention.
- **Does the current documentation cover it?** If yes, follow it. If it is *partially*
  covered, note the gap.
- **Is this genuinely new?** A new third-party integration, a new queue, a new auth
  mechanism, a new architectural layer — then it needs R&D (Phase 4) before code.

**Never introduce a new dependency, library or architectural pattern without flagging
it first.** Adding a package is a decision with a maintenance tail, not an
implementation detail.

## Phase 4 — R&D (only when Phase 3 says it is new)

1. Establish how the codebase solves the *nearest existing* problem.
2. Research options. Prefer what is already in `package.json` over anything new.
3. Write a short proposal: the options, the recommendation, the trade-off, the blast
   radius.
4. **Get approval before implementing.** Then implement the approved option.
5. If it establishes a new convention, propose a documentation change (Phase 8).

## Phase 5 — Implement

Follow the layer contract in `backend-conventions.md`, in dependency order:

```
migration -> model -> repository -> validation schema -> service -> controller -> route -> mount -> swagger -> seed rows
```

Rules that are not negotiable:

- Copy the **sibling file's** shape — naming, import style, export style, error handling.
- Every response through `generalResponse`. Every input through `validationMiddleware`.
- Services never touch `res`. Controllers never reach past services to models.
- **Never edit a migration that has already run.** Add a new one.
- Apply the security checklist in `security.md` as you write, not afterwards.
- Reach for a pattern from `design-patterns.md` rather than inventing structure.

## Phase 6 — Verify (before claiming anything works)

In order:

1. **Type check / build.** `npm run build` or `tsc --noEmit`.
2. **Run the tests** if the repo has them — one repo has no jest setup at all.
3. **Exercise the actual endpoint.** Start the server, call it, look at the response
   envelope. A route that type-checks can still 500 on the first request.
4. **Check the failure paths**, not just the happy one: unauthenticated, wrong role,
   not-found, invalid input.

**Never report work as complete on the strength of a successful compile.** If you could
not run it, say exactly that — "this type-checks but I could not exercise it" — rather
than implying it works.

## Phase 7 — Security review (mandatory, every change)

Walk the checklist in **`security.md`**. At minimum, for any change touching a route:

- Is it authenticated, and gated to the right audience/permission?
- Does it check **ownership** — can caller A reach caller B's rows?
- Is every input validated, with `sort`/`order` allow-listed?
- Does the response leak anything it should not?
- Does any request value reach raw SQL, an `ORDER BY`, or a file path?

State the outcome. "Security review: no new surface, existing gates unchanged" is a
valid outcome; silence is not.

Before a production deploy specifically, this per-change checklist is not enough on its
own — run `security-audit-playbook.md`, which walks the full surface (including
categories a single change rarely touches: admin routes, dependencies, production
configuration) and closes with a severity-tagged report, not just a stated outcome.

## Phase 8 — Document what changed

- A new convention, a new pattern, or a corrected claim → **propose** an edit to the
  canonical docs.
- Repo-specific facts (new env var, new module, new trap) → the repo's own code and
  comments, in the house style. Not into these documents.
- Shared conventions → `docs/` in the canonical folder, then copy out to the
  destinations listed in that folder's README (there is no sync script).

**Canonical docs and skills are proposal-only for an AI session.** Research it, verify
it, write the proposed change — a human approves before it propagates. A wrong rule in a
skill silently becomes the rule for every repo and every future session, which is far
more expensive than a wrong line of code.

---

## Standing rules

**Evidence.** Never state a verbatim quote you have not diffed against the file. Never
give a count you have not counted. If confidence is lower than the sentence implies,
lower the sentence.

**Scope.** Do what was asked. No opportunistic refactors, no drive-by reformatting, no
"while I was in there". Raise it separately.

**Git.** Do not commit or push unless explicitly asked. Never `--no-verify`. Run
`git status` before anything that could discard work.

**Comments.** This codebase comments the **why** — the constraint, the bug that
motivated the code, the thing that would surprise a reader. Match that. Do not add
comments restating what the code does.

**Reporting.** Say what you changed, what you verified, and what you did **not** verify.
Unverified work reported as done is the most expensive failure mode in this process.
