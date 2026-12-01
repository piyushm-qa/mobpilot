# Security

Applied to **every** change, while writing — not as a review afterwards. Phase 7 of
`development-process.md` requires you to state the outcome; silence is not an outcome.

These rules come from auditing real frontend codebases and the backends they call. Where
a portable architecture is named, it is described in full in `design-patterns.md` — this
file does not repeat it, only points at it and states the frontend-specific consequence.

---

## Token storage

**Never build a token that cannot be revoked.** The anti-pattern seen repeatedly: a
long-lived token with an effectively permanent expiry, issued once at sign-in with no
server-side revocation mechanism at all — there is no rotation family, no reuse
detection, nothing to invalidate if the token leaks. Worse, the token's payload carries
the whole user record, not an id — so every decoded token is itself a PII leak, and any
field added to the user table is silently baked into every token already issued.

> **Trap:** treating the token payload as a convenient place to avoid a second lookup.
> A JWT is not private storage — anything in the payload is readable by whoever holds
> the token, including the browser itself, a proxy, or a log line that happened to print
> it. Put an id in the payload and look the rest up; never put the record in the payload.

Build against the portable access+refresh architecture instead — short-lived access
token, rotating refresh token, single-flight refresh, cross-tab sync, and a splash state
while the session resolves on boot. That architecture, and why each piece exists, is
`design-patterns.md`'s territory; this file only states where the frontend half of it
may live.

### Where the token lives

- **In memory** (a store slice or module-level variable, never persisted) is the safest
  place for the access token: it disappears on tab close or refresh, which is exactly
  the point — the refresh flow exists so losing the access token on reload is cheap.
- **An `httpOnly`, `secure`, `sameSite` cookie set by the backend** is the safest place
  for the refresh token, because it is never readable by frontend JavaScript at all. If
  the backend can set cookies for this app, prefer this over anything the frontend has
  to store itself.
- **`localStorage` or `sessionStorage` are the wrong place for either token.** Both are
  plain, synchronous, script-readable storage — any successful XSS on the page, from any
  dependency, reads every token sitting there in one line. This is not a theoretical
  risk; it is the entire reason the alternatives above exist.
- If the backend genuinely cannot set cookies for this client (a cross-origin API with
  no cookie support, or a browser-extension context with its own storage model), treat
  whatever storage you do use as sensitive: scope it as narrowly as the platform allows,
  and do not also write PII next to it in the same object.

---

## PII and auth data in console output

**Never let a `console.log` that touches a token, a full API response, or a raw form
value survive into a production build.** This is its own checklist item, separate from
general logging hygiene, because it fails a different way: it does not error, it does
not fail a type check, and it does not show up in a diff review unless someone is
specifically looking for it — it just ships, silently, on every request.

> **Live bug — do not copy this:** a sign-in handler logged the full response body from
> the authentication endpoint on every attempt, including the access token and the raw
> user object, because the statement was added for local debugging and never removed
> once the feature worked. The production build did not strip console statements, so the
> token and the user's PII landed in the browser's own devtools history on every
> employee's machine, and in any error-monitoring integration configured to capture
> console output alongside stack traces.

Treat three shapes as automatically suspect in review: a bare `console.log(response)` or
`console.log(response.data)` on any auth or profile call, a log statement inside a form
submit handler that prints the raw field values (which may include a password field
before it is cleared), and any log line built by spreading an entire object instead of
naming the one field that was actually being debugged.

---

## Sensitive document and file URLs

**A URL that is hard to guess is not a permission check.** If a document, an export, or
an uploaded file is reachable by anyone who has the URL — no session, no token, no
ownership check on the server that serves it — then "access implemented as obscurity is
not access control." A URL leaks constantly and by design: browser history, referrer
headers, shared links, screenshots, a support ticket pasted into chat. Every one of those
channels turns an unguessable-in-theory URL into a public one in practice.

> **The failure this prevents:** an entity's generated document is served from a static
> file host or an unauthenticated route, keyed only by an id or a token in the path. The
> path was never meant to be shared, but nothing on the server actually checks who is
> asking — so the first time a link is pasted somewhere outside its intended audience,
> anyone in that channel can open it, forever, with no way to tell it happened.

If a resource must be reachable by URL at all, put the authorization check on the route
that serves it, the same way any other authenticated endpoint is gated — not on the
difficulty of guessing the path.

---

## Frontend/backend endpoint drift

**Treat a call to a route the backend no longer serves as a bug, not a runtime
surprise.** The frontend's API-call layer accumulates function names and paths over
time, and nothing forces it to stay in sync with the backend that actually defines those
routes. A route gets renamed, deprecated, or moved during a backend refactor, and the
frontend function that calls it is never updated — so the failure surfaces only at
runtime, for whichever user hits that flow first, as a 404 or a silently-empty response,
never at build time and rarely in review.

This is the same drift problem covered in depth, with concrete detection patterns, in
the backend folder's `backend-bugs.md` — see that file rather than re-deriving it here. The frontend-side
consequence worth stating explicitly: any API-call layer that is not generated from, or
checked against, the backend's actual route list is drifting from the day it is written,
not from the day someone happens to notice.

---

## Validation-surface parity gaps

**A validation rule must apply everywhere the field it protects can be edited, not just
on the surface that was built first.** The repeated pattern: an inline quick-edit control
for a field enforces a rule — a format, a range, a required check — that the equivalent
full-form surface for the same field does not, because the two were built at different
times by different passes and nobody re-checked the first one when the second shipped.

This is a two-sided gap, not a purely frontend bug. It only exists because the backend
enforces the rule on neither surface's request path either — if the API itself validated
the field on write, the missing frontend check on one surface would be a UX gap, not a
data-integrity hole. Flag both halves when you find one: the frontend surface missing the
rule, and the endpoint accepting the value without it.

- [ ] Recommended check to add: a lint or test pass that walks every field with a
      validation rule on one entry surface and confirms the same rule is declared
      wherever else that field is editable — no such check is known to exist yet.

---

## The multi-flag-gate trap

**A gate meant for one class of user or record must check every flag the real condition
depends on, not one boolean standing in for all of them.** The recurring shape: a screen
or action is meant to be reachable only by, for example, an entity that is both active
*and* approved *and* not archived — but the gate in the code checks a single flag, one of
the three, because at the time it was written that flag happened to be sufficient. It
stops being sufficient the moment a record can be approved-but-archived, or
active-but-unapproved, and nothing forces the gate to be revisited when that becomes
possible.

> **The failure this prevents:** these gates are invisible when wrong — the wrong class
> just gets a dead end, not an error. There is no exception, no failed request, no red
> banner. The entity passes the single-flag check, lands on the screen or reaches the
> action, and then the page is simply empty, or the action simply does nothing, because
> every other assumption downstream still expected the full set of flags to be true.

When you write or touch a gate, write down the real condition in full — every flag it
depends on — before writing the check, and make the check test all of them together.

---

## Closing checklist

- [ ] Token stored per the rules above — access token in memory, refresh token in an
      `httpOnly` cookie where the backend supports it, never in `localStorage` or
      `sessionStorage`, and never carrying the whole user record as payload.
- [ ] No `console.log` of a token, a full API response, or a raw form value reaches the
      production build.
- [ ] Every document/file URL that should require authentication is checked on the
      server that serves it, not just hard to guess.
- [ ] The API-call layer's routes are checked against the backend's current route list,
      not assumed — see the backend folder's `backend-bugs.md` for the drift pattern.
- [ ] A validation rule added to one entry surface for a field is also present on every
      other surface that edits the same field, and on the backend endpoint itself.
- [ ] Every gate that depends on more than one condition checks all of them together, not
      a single flag standing in for the rest.
