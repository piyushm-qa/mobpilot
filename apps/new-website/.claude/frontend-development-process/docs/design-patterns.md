# Design patterns

The patterns these frontend repos actually use, and when to reach for each. Grounded in
real code, read across several sibling projects — not a components-library catalogue. If a
pattern is not here, it is probably not in use here, and introducing a new one is an R&D
decision (see `development-process.md`), not something to slip into a routine change.

Shapes below are illustrative — a generalized description of what the real files look
like, not a verbatim quote of any single one of them.

---

## Auth split-hero shell

The headline pattern of this file. One shell component owns the layout every
authentication screen shares — a two-pane frame, a branding or illustration side and a
form side — and exposes a small, stable prop surface:

```
<AuthShell title="..." subtitle="..." footer={<FooterLink .../>}>
  {/* page-specific form goes here */}
</AuthShell>
```

Sign-in, sign-up, OTP-verify, forgot-password and reset-password are each a thin page
that supplies its own form and drops it into this shell. The shell owns layout and chrome;
the page owns its own state, validation and submit behaviour.

**Treat this as one shared component, built once, not re-derived per project.** The whole
point of naming it here is so the next auth screen extends this shape instead of
reinventing it from a blank file.

> **Trap:** This exact shape — the shell, its prop surface, and even its paired
> validator file — has been hand-copied from project to project instead of reused,
> specifically *because* it was never written down anywhere as a canonical component.
> Each copy drifts a little further from the last one: a prop gets renamed on one copy
> and not the others, a validation rule gets tightened in one place and left stale
> everywhere else, and nobody can say with confidence which copy is "the real one." That
> silent re-derivation, and the bugs it reintroduces each time, is the direct reason this
> pattern is being written down here, once, canonically.

---

## Route-guard + provider/context/hook triad

Four pieces, always used together:

- **A context provider** wrapping the app, holding the session — user, tokens, a
  "resolving" flag — and the actions that mutate it: sign in, sign out, refresh.
- **A consuming hook** that every component uses to read that context. Nothing reaches
  into the provider's internals directly; the hook is the only door.
- **A private-route guard** wrapping any route that requires a session. It redirects to
  sign-in when there is none, and renders a neutral loading state (never the protected
  page) while the session is still being resolved.
- **A public-only guard**, the mirror of the above, on sign-in/sign-up/forgot-password:
  it redirects an already-authenticated visitor away, so a signed-in user landing on the
  sign-in URL doesn't see a form for a session they already have.

**Reach for this triad for any route with a logged-in/logged-out distinction.** Writing
the check once, in the guard, is what keeps every route consistent; writing it inline at
each call site is what lets one route quietly diverge from the rest.

> **The failure this prevents:** the anti-pattern this replaces is a raw inline check —
> reading whether a token happens to exist in storage — repeated at the top of whichever
> component happens to need it that day. It answers "is there a token," never "is the
> token still valid," and carries no refresh-token handling at all. The first request a
> user makes with an expired token simply fails; there is no attempt to refresh it and
> retry transparently, so a session that should still be alive presents as a hard logout.

---

## Portable auth architecture — the target shape

Build toward this shape, not partway to it. Five pieces, together:

- **An access-token / refresh-token pair.** A short-lived access token authorizes each
  request; a longer-lived refresh token, used only to mint new access tokens, is never
  sent on ordinary requests.
- **Single-flight refresh.** When several requests discover an expired access token at
  once, they share one in-flight refresh call rather than each firing its own — a naive
  implementation without this sends a burst of concurrent refresh calls, and the race
  between them can invalidate a token another request already depends on.
- **Cross-tab sync via storage events.** Signing out in one tab — or a refresh completing
  in one tab — should be visible in every other open tab of the same app, so one tab
  doesn't keep acting on a session another tab has already ended.
- **Route guards** — the triad above, sitting on top of this token layer rather than
  reimplementing session logic of their own.
- **A splash or loading state while the session is resolved on boot.** The first render,
  before the app knows whether a stored token is still valid, must show neither the
  signed-in view nor the sign-in form — showing either one is a guess that will be wrong
  part of the time.

**Any new auth implementation starts from this shape**, even on a project whose current
auth predates it and hasn't been migrated yet. Partial adoption — refresh tokens without
single-flight, or guards without cross-tab sync — reintroduces the exact races this
architecture exists to remove.

---

## Composed vs. monolith auth pages

The same feature, built two structurally different ways, in real sibling codebases:

- **Composed**: an SSO-button row, a terms-and-privacy footer, a captcha widget, and a
  branding panel each live in their own small, single-purpose file. The page itself is a
  thin assembly: it drops those pieces and a form into the shell above.
- **Monolith**: one file, 500-plus lines, mixing local state for every field, two inline
  API calls, inline validation, and inline navigation logic, all in the same component
  that also renders the markup.

**Build the composed version.** A file that only renders an SSO-button row can be read,
tested, and changed in isolation, without holding the whole page's state machine in your
head. A 500-line file mixing four concerns can't be safely touched piecemeal — any change
to validation risks the state logic sitting three screens above it in the same file, and
the only way to be sure is to read the whole thing first.

---

## Factory-generated data-fetch actions

One shared factory function wraps a data-client call — REST or GraphQL — and generates
many actions from it, rather than each component writing its own bespoke fetch logic:

```
const fetchList   = createAction("list",   (params) => client.query(LIST_QUERY, params));
const fetchDetail = createAction("detail", (id)     => client.query(DETAIL_QUERY, { id }));
```

Each generated action gets loading, error, and success handling for free from the
factory. A component that needs a new endpoint adds one factory call; it does not write a
new `useEffect` with its own `try`/`catch` and its own loading boolean.

**Reach for the factory over a bespoke fetch** whenever the shape — call, then loading,
then data-or-error — matches every other action already in the file, which in practice is
almost always true for a plain data-fetch. Save the bespoke path for genuinely
non-standard cases: a call with side effects beyond fetching, or a response shape the
factory's success handler can't represent.

---

## CMS block-registry pattern

Covered in full in `frontend-conventions.md`; named here because it is a design pattern
in its own right, not only a foldering convention. A content-driven page renders from a
registry that maps a block-type identifier to the component that renders it, instead of
hardcoding that page's content directly into the page file. See `frontend-conventions.md`
for the registry's shape and the no-destructure trap that comes with it — it is not
re-explained here.

---

## Anti-patterns present in these codebases

Know these so you do not spread them further.

**God page and container components.** Individual files of 2,000 to 3,300-plus lines,
concentrating an entire feature's form state, validation, API calls and submit logic in
one place. This is the same failure backend documents as god services — see
`frontend-conventions.md` for the foldering fix; it is not re-derived here.

**Auth UI built as scaffolding only.**

> **Live bug — do not copy this:** a sign-up page's submit handler logged the form
> values to the console and called the router's navigate function unconditionally,
> because the page had been built as UI scaffolding before the real dispatch call and API
> integration were wired in — and that wiring step was never finished. Every input,
> valid or not, "succeeds," because nothing is ever sent to a server that could reject it.

**A hardcoded boolean standing in for real session state.** A literal `true` left in
place of the actual authenticated flag during early development, never wired to the real
store. It is indistinguishable from a working session right up until a page reload, a
second tab, or an actual sign-out — all of which consult the real store, and all of which
then disagree with it.

> **Live bug — do not copy this:** a shared layout component's markup referenced a child
> component — a captcha widget, in one case — that was never imported anywhere in the
> file. It is dead code today, because nothing renders that branch yet, but it crashes
> the instant someone actually wires that branch in, precisely because it is the shell
> component advertised for reuse across every auth page, and nobody re-checks a shell
> that already "works" on the paths currently exercised.

**Full page components built but never registered in the router.** Extra auth steps and
account-recovery flows exist as complete, working files on disk, reachable from nowhere
in the route table — orphaned before anyone ever sees them.

**A hand-rolled validator regex duplicated in more than one place** instead of imported
from a single shared validator module. The two copies drift the moment a fix lands in
one and not the other, and from then on the same input is valid on one screen and
rejected on another.

> **Trap:** Do not build a global "force logout" mechanism that pattern-matches the raw
> **text** of an error message — matching on the string "session expired," for instance
> — instead of a structured error code. A human-readable message is not a safe thing for
> code to branch on: an unrelated error that happens to share similar wording forces an
> unwanted logout, and a harmless copy edit to that message text silently breaks the
> check with no compiler or test to catch it.

> **Trap:** Reaching for `text-overflow: ellipsis`, a `max-width` plus clip, or a generic
> truncate helper is a default space-saving move, not a free one — check whether the
> product's truncation policy actually allows it before applying it anywhere. Some
> products require every value — a label, a button, a filter value — to render in full,
> always; on those, a truncated value isn't a smaller version of the same information, it
> is missing information the person has no way to recover without opening something
> else. The fix on a no-truncation product is to resize the container, wrap the text,
> shrink the type, or reflow the layout — never to hide characters behind "…". See
> `variants.md` for the truncation-policy axis and how to check which policy applies to a
> given product before choosing either approach.

---

## Closing checklist

- [ ] New auth screen? Build it from the split-hero shell, not a new page shell.
- [ ] New protected or public-only route? Wrapped in the matching guard from the triad,
      not a fresh inline token check.
- [ ] New or touched token handling? Matches the portable architecture — pair, single-flight
      refresh, cross-tab sync, boot-time splash — not a partial version of it.
- [ ] New auth page? Composed from small, single-purpose files, not grown as one large
      component mixing state, API calls, validation and navigation.
- [ ] New data-fetch action? Generated from the shared factory unless its shape is
      genuinely non-standard.
- [ ] Content-driven page? Rendered from the block registry, not hardcoded in the page
      file.
- [ ] Submit handler actually calls the real dispatch/API layer — never logs and
      navigates unconditionally.
- [ ] Session state reads from the real store — never a hardcoded stand-in boolean.
- [ ] Every component a shared shell references is actually imported.
- [ ] Every page built is actually registered in the router.
- [ ] Validation regex lives in one shared validator, not duplicated per file.
- [ ] Any logout-on-error logic branches on a structured error code, never on message text.
- [ ] Truncation is a checked decision against the product's stated policy, never a
      default reach.
