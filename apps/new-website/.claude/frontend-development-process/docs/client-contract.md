# Client contract

What a web client (a member app, a partner app, an admin panel or a browser extension) has
to do so the backend's guarantees actually hold. The server can bind a session to a device,
and detach that device's push registration at logout, only if the client says which device
is asking; it can gate an outdated build only if the client reads the code it sends back.
This file is the client half of those rules. It builds on `security.md` (where tokens
live), `design-patterns.md` (the access/refresh architecture) and `auth-and-flows.md` (OTP
screens) without restating them, and where a backend owner file already holds a rule, it
points there.

> **Scope warning.** Header names, status codes and error codes differ from backend to
> backend. One answered the same account state with 400, 401 or 403 depending on the
> endpoint, and the surveyed backends each read a different set of client headers, or
> none. Read the contract of the backend you are calling (the backend folder's
> `multi-client.md` and `api-limits-and-errors.md`) first. If its half is missing, say so.

---

## Client headers on every call, refresh included

**Build the client headers in one function, and have every transport call it**: the main
HTTP instance, the bare refresh instance, `fetch`-based streaming calls, the service
worker and an extension's background context. Send them on every request, not only on
sign-in. The header set, the platform enum and what goes wrong when only some paths send
them are in the backend folder's `multi-client.md`.

The refresh call is the one that gets missed. It goes through a separate instance with no
interceptors so it cannot loop, but that instance still needs the headers and the base
URL. One client refreshed through the global HTTP client with a relative path, so the
refresh went to the SPA's own origin and never reached the API. A refresh without the
device header can leave the new session bound to no device (`sessions-and-tokens.md`,
"Where the state lives").

**Generate the device id once, and keep it across sign-outs.**
- **Generating it.** Use `crypto.randomUUID()`, stored under one key.
- **Reading it.** Validate it against the format the backend accepts on every read (one app checks
  `^[A-Za-z0-9-]{8,64}$`). Replace a value that fails, so a corrupted value cannot lock a browser out.
- **Adopting it.** Use an id the server mints in its place.
- **Signing out.** Clear every session key except this one.
- **What it is not.** An identifier, not a credential (the backend folder's `multi-client.md`).

**Ship a new custom header only after the server allows it** (`multi-client.md`,
"Allow-list where the preflight is answered"). **Social sign-in POSTs the provider ID
token through the same header builder**; everything else about it is the backend folder's
`sso.md`.

---

## Token storage: what this adds to `security.md`

- **Do not hold a refresh token the client never uses.** A partner app stored its refresh
  token in `localStorage` but never refreshed; its only use was one call at logout, so a
  script-readable credential valid for 30 days sat there for a single request. Either run
  the refresh flow, or agree with the backend how logout ends the session without it.
- **Any code path that creates a session replaces every session key.** One handoff page
  stored a new access token but left the previous session's refresh token in storage.
  The next logout sent that stale token, and nothing for the current session was revoked.
- **Read the access token's expiry.** A client that never reads `expires_in` learns a
  token has died only when a request fails.

> **Trap:** treating `expires_in: 0`, or an access token with no `exp` claim, as a
> long-lived session. On a backend that checks only the signature or the account row, a
> token that never expires cannot be ended by logout, reset or refresh revocation (the
> backend folder's `sessions-and-tokens.md`, "Stateful or stateless"). Report it to the
> backend owner.

---

## Refresh: one at a time, across every tab

`design-patterns.md` requires single-flight refresh. **The guard has to cover every tab,
not just one module.** A promise in module scope stops duplicate refreshes inside one tab,
but two tabs can both read the stored refresh token before either writes the new one.
With reuse detection, the second request looks like a replay and revokes a healthy session.

- **Hold a cross-tab lock around the refresh, and re-read the stored refresh token once
  you hold it.** If another tab has already rotated it, use the new pair instead of
  refreshing again. Prefer `navigator.locks.request`. A storage-based lock is advisory
  only and depends on that re-read-and-adopt step. Web Locks do not span a content script
  and the extension's own origin, so extensions use the single-context rule below.
- **In an extension, refresh from one context only.** The panel, popup and scripts ask
  the background service worker, which keeps one in-flight promise and answers with the
  newer token if the caller's is stale. No reply is a network failure, not a logout.
- **One retry per request.** A second 401 after the retry is a failure, not a new refresh.
- **When refresh fails,** clear the local session, show the backend's message and route to
  sign-in, once for all failed requests. A network error or timeout is not a refresh
  failure. Before destroying a session, check whether another context just rotated it.

> **Live bug — do not copy this:** two web apps at the time of writing turn any refresh failure into
> a forced logout, offline and 5xx included. A train tunnel signs the person out.

> **The failure this prevents:** an extension's panel, background worker and injected
> script shared one session with the website. One refresh killed the others' access token;
> each read the error as a logout and wiped the session, once mid-task after the user had
> paid credits. The fix needed a short server grace window plus, on the client, a refresh
> lock, "adopt the token if it changed" and a check before destroying a session.

---

## One response handler, called by every transport

**Handle responses in one function that every transport calls**: the axios interceptor,
and every `fetch` wrapper after it has parsed the body. A `fetch` Response has no `.data`,
and one streaming path that read it never saw the maintenance flag. Status handling,
retries and `Idempotency-Key` reuse are the table in the backend folder's
`api-limits-and-errors.md`, "The error contract clients rely on"; branching on message
text is the trap in `design-patterns.md`.

**Skip refresh-and-retry for credential-presenting calls**: sign-in, social sign-in, OTP
verify, refresh and handoff redeem. A 401 there means wrong credentials or a dead refresh,
not an expired session. The backend docs assume these calls sit under `/auth/*`; where the
client matches them by path, check that every one of them does.

**Route the `MAINTENANCE` body code (a 503) to a full-screen maintenance state, and the
`UPDATE_REQUIRED` body code (status: the backend folder's `api-limits-and-errors.md`, not
yet chosen) to a full-screen update-required state.** Decide on the body code, not the
status: a gateway, a cold start or a crashed
process also returns 503. The contracts are the backend folder's `maintenance-mode.md` and
`force-update.md`. The update state matters for store-distributed clients such as
extensions; a web SPA's equivalent is the stale-bundle reload below. Both wrong readings of
a 503 have shipped:

- **Every 503 treated as maintenance.** One extension called any 503 from job creation
  "down for maintenance", though its backend had no maintenance mode.
- **Every 503 treated as transient.** Another showed a "can't reach the server" banner
  for any 502, 503 or 504 without reading the body. Its recovery probe hit the exempt
  status endpoint, got a 200 and cleared the banner; the next call failed again, and the
  full-screen state appeared only on the next panel open, visibility change or "online"
  event.

**A 200 from the status probe is not "all clear"**; read its flag. **Show the server's
message and end time**, not fixed copy. **Ship the handler before the gate is needed**: a
build already in users' hands cannot handle a response it was never written for, so a
store-distributed client needs the screen in its first release.

---

## A refusal the user can fix opens the fix

The server's half is the backend folder's `api-limits-and-errors.md`, "A refusal the user can fix
names what to fix": a 400 `MISSING_REQUIRED_FIELDS` with `data.fields`, and the same endpoint
accepting those fields with the action.

- **Mirror the requirements table, and keep a registry of how to ask for each field.**
  - The screen reads its copy to show the fields before the user presses Save.
  - A case-table test runs the same cases as the server's test, from a shared vectors file or a
    mirrored table. Do not read the other repo's source from a test: that only passes when both
    repos are checked out side by side.
  - The registry reuses the control the create and edit forms already draw for that field.
  - A test checks both directions: every field the table can name has a registry entry, and every
    entry is reachable from a rule.
- **One dialog for every screen that can start the action** (the detail page and the list). It asks
  for what the table names, and one Save sends field and status together.
- **The server's `data.fields` wins.** On a `MISSING_REQUIRED_FIELDS` refusal the dialog reopens and
  asks for exactly those fields, so stale row data, a list row without the column, or a server ahead
  of the bundle still work. Every other refusal (permission, lock) keeps its own message.
- **A missing field never disables the option.** It is fixable in the dialog; grey the option out
  and the dialog can never open, so the feature silently does nothing. Show it next to a real
  refusal, never instead of one, and pin both with a test.
- **No toast for this code.** A generic error toast over a dialog that is already asking for the
  field reads like a dead end. Branch on `meta.code`, never on the message.

> **Trap:** Redux Toolkit's `createAsyncThunk` with `rejectWithValue` does not throw:
> `dispatch(thunk())` resolves with a rejected action, so a dialog awaiting it never sees the
> refusal. Await `dispatch(thunk()).unwrap()`, which throws the rejected value, or re-throw that one
> code from the handler in the shape the dialog reads.

> **Trap:** do not let a dialog's `onOk` promise reject. Catch the refusal, hand it to the caller
> and keep the dialog open. An unhandled rejection from a component-library dialog once failed a
> test suite in which every test was green.

---

## Stale bundles: the web's force update

A tab opened before a deploy runs the old bundle, whose lazy chunks are gone from the
server. **Reload once when a chunk fails to load, and serve `index.html` with `no-cache`.**

- **Catch the failed chunk in one place and reload once.** On Vite (check `variants.md`),
  listen for `vite:preloadError`; on a webpack build such as CRA, catch `ChunkLoadError` or
  the failed import in one `lazy()` wrapper. Guard the reload with a `sessionStorage` flag
  so a broken chunk cannot loop, and clear the flag (or store a timestamp) after a
  successful load so the next deploy in the same tab can still recover. One web app uses a
  lazy-import wrapper with the same `sessionStorage` guard.
- For long-lived tabs, poll a `version.json` generated at build time, fetched with
  `cache: 'no-store'`, and offer a reload when it changes.
- The `index.html` header rule is the backend folder's `api-limits-and-errors.md`,
  "Caching of sensitive responses". Two web apps shipped a server config with no rule for
  it, so whether users got a deploy was up to the browser's cache.

---

## Logout: every surface, one action

**Every sign-out surface runs the same logout action**: the header menu, the settings page,
account deactivation and deletion, and the forced logout after a 401. Its push half (call
the backend, then `deleteToken()`, then clear auth state; separate `try` blocks; a latch so
concurrent 401s run it once) is the backend folder's `push-and-sessions.md`, "Client
contracts".

**Logout must reach the server even when the access token has expired**, as it is in a tab
left open overnight. Logout sits under `/auth/*`, where the 401 interceptor never
refreshes, so it is not replayed after a 401: either refresh explicitly before calling
logout, or use the backend's refresh-token logout (the backend folder's
`sessions-and-tokens.md`, "Logout must reach the server").

**Every step of logout has a timeout, and the local clean-up always runs.** Race the server call
and the push-token removal against a short limit (2 seconds in one app), then clear storage and
redirect whatever happened. Give the HTTP client a default timeout too: axios has none.

> **Live bug — do not copy this:** one app's forced logout races its push clean-up against
> 2 seconds, but its sign-out button awaits the same clean-up with no limit, through an HTTP client
> with no timeout. A slow network leaves the person stuck on a sign-out that never finishes.

---

## Push registration

The push client contract (one service worker per scope, re-registration, what the client
cannot block) is the backend folder's `push-and-sessions.md`, "Client contracts". Two
client rules are not there:

- **POST the push token to the backend's registration endpoint after a post-login
  permission grant**, and never after logout. Rely on a token header being picked up
  from other calls only if the backend documents middleware that reads it
  (`backend-conventions.md`, "Token capture — the trap"). One partner app called an
  unread-count endpoint to deliver the token in a header; its backend read the header
  only at sign-in and on a device endpoint the app never called, so push stayed off until
  the next login.
- **Debounce and jitter push-triggered refetches.** In one app every push reached every
  open tab and each refetched at once, so a push to everyone became a synchronized burst
  of GETs. Use the debounced revalidate from `state-management.md`, plus a random delay.

---

## Uploads

The server is the gate (the backend folder's `storage-and-uploads.md`). Client checks
exist to fail fast and explain, and they are honest only if they match the server.

- **Mirror the server's rules from one shared constant**: allowed types, the
  type-to-extension match and each size cap. Check at pick time and again before upload.
  One member app had four image pickers with four rule sets, one with no size check
  despite a documented 5 MB cap. Browsers take a file's type from its extension, so a
  renamed file passes any extension or MIME-type check. It is UX, never security.
- **Do not advertise SVG** in an `accept` attribute, hint or message. SVG can carry script.
- **Show the server's 400 or 413 message** when it rejects a file. It knows which rule failed.
- **Abort a multipart upload that fails.** When a part upload or the completion call
  fails, call the backend's abort endpoint. One partner app had an abort helper that
  nothing called. Part uploads carry no auth header, and the client reads each part's
  `ETag`. A missing `ETag` means the bucket's CORS setup does not expose it: a backend fix.
- **Render stored files through one helper that passes absolute URLs through
  unchanged.** Treat a bare key in a response as a backend misconfiguration to report
  (`storage-and-uploads.md`, "Keys and URLs"), and never hard-code the CDN host in the
  client. One app wrote a display helper and never called it.

---

## OTP

The send/verify contract (show `expires_in`, enable Resend at
`resend_available_at`, no double send, verify with the returned purpose and `flow_id`,
keep a reset token in memory only) and its double-send live bug are the backend folder's
`otp.md`, "Client contract: send and verify". Screen behaviour is in `auth-and-flows.md`.

---

## Never a token in a URL

**Handle a handoff code in this order**: read it from the URL fragment (`#code=`), drop the
fragment from history, then POST it to the redeem endpoint. Never persist it. **Send a
socket token only in the handshake's `auth` payload.** The rule and its failure are the
backend folder's `sessions-and-tokens.md`, "Never a token in a URL"; the handoff flow is
`multi-client.md`; wording for a failed code is `auth-and-flows.md`.

---

## Checklist

- [ ] Every transport, refresh included, sends the client headers from one builder and uses
      the base URL; a new header ships only after the server's allow-list includes it.
- [ ] No unused refresh token is stored; a new session replaces every session key; an
      `expires_in` of 0 or a token with no `exp` has been reported, not accepted.
- [ ] Refresh is single-flight across tabs and re-reads the token under the lock; an
      extension refreshes from one context; one retry per request.
- [ ] One response handler serves every transport; credential-presenting calls skip
      refresh-and-retry; the `MAINTENANCE` and `UPDATE_REQUIRED` body codes go to
      full-screen states.
- [ ] A fixable refusal (`MISSING_REQUIRED_FIELDS`) opens one shared dialog that asks for the
      server's `data.fields`; a missing field never disables the option; no toast for that code;
      thunks are awaited with `.unwrap()`.
- [ ] A failed chunk load reloads once behind a flag cleared after a good load;
      `index.html` is served `no-cache`.
- [ ] Every sign-out surface runs one logout action (push half per `push-and-sessions.md`),
      and it reaches the server with an expired access token.
- [ ] The push token is POSTed after a post-login grant; push-triggered refetches are
      debounced and jittered.
- [ ] Upload checks come from one constant; no SVG advertised; the server's 400 or 413 is shown;
      failed multipart uploads are aborted; stored files render through one helper, with
      no CDN host hard-coded.
- [ ] OTP screens follow `otp.md`'s client contract.
- [ ] No token appears in any URL; a handoff code is read from the fragment and dropped
      from history before redeem.
