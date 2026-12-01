# Backend bugs

A fast, symptom-first index into backend bugs, most of which are already written up in
depth elsewhere in this folder. `security.md`, `design-patterns.md` and
`backend-conventions.md` each carry real `Trap` and `Live bug` callouts with the
forensic detail — this file does not re-derive any of that. It exists so a symptom can
be looked up in one place and pointed at the right doc, and it carries a small amount
of content that is not written anywhere else yet: Swagger/OpenAPI drift, and the rule
that a docs-gating middleware has to be checked with a real request, not just read.

Use this file first when you recognise a symptom but do not remember which doc
explains it. Use the doc it points to when you need the actual rule, the reasoning, or
the pattern to copy.

Client, session, OTP, push, upload and bulk-work bugs have their own index below, which
points at the topic file that owns each rule.

---

## Already documented elsewhere

**A single service file has grown to thousands of lines and now owns several unrelated
features at once.** Two people touching the same file for two different reasons is how
an unrelated change breaks a feature nobody meant to touch. The fix is foldering by
feature, not a rewrite. → see `design-patterns.md`

**A rate limiter on a sensitive route is commented out, usually "temporarily."** A
disabled limiter on login, OTP send or registration is an open door the moment it
ships, and a `TODO` left in the code is not the same as the limiter running. → see
`security.md`

**A health-check endpoint reports the service as down when only its rate limiter's
backing store is unreachable.** Mounting `/health` behind a limiter means a Redis
outage — nothing to do with the service's actual health — flips every uptime check red
at once. The health route has to be mounted ahead of the limiter, not behind it. → see
`backend-conventions.md`

**A refresh token keeps working after it has already been used once, or works long
after the session should have ended.** This is the rotation-family, reuse-detection
and replay-window contract: a used token must not be usable again, reuse has to revoke
the whole family rather than just the one token, and a replay window is scoped tightly
enough that it closes an operational gap without reopening a security one. → see
`security.md` for the mechanism and `sessions-and-tokens.md`, "Rotation, reuse and grace:
the concrete rules"

**A field that was never meant to leave the server — a password hash, an internal id,
anything PII — shows up in a response body.** This is what an explicit attribute
allow-list on every outbound read is for: list what a response is allowed to contain,
rather than trusting that nobody adds a sensitive column to the default set later. →
see `security.md`

---

## Index: web and mobile clients, sessions, uploads, bulk work

Symptom-first pointers for the bug classes a cross-backend audit found in client
contracts, sessions, OTP, push, uploads and bulk work. Each entry names the symptom, one
cause seen in practice and the file that owns the rule; the fix, and the detail behind
it, live in that file.

### Client contract and old builds

**A new client release fails every request at the CORS preflight.** The build sends a
new custom header (an app-version or platform header) that the preflight layer's
allow-list does not name yet, so the browser blocks the request before it reaches any
route. → see `multi-client.md`

**Rate limits lock out a whole office or mobile network at once, or a caller dodges them
with a forged header.** An IP-keyed limiter puts every phone behind one carrier NAT
address into one bucket, while a limiter that hand-parses the left-most
`X-Forwarded-For` entry lets a caller mint a fresh bucket per request behind a proxy
that appends to a client-supplied header. → see `multi-client.md`

**A minimum-version gate ships, and the old builds it was meant for ignore it.** A gate
only helps builds that already contain the client-side handler for its response, so a
gate added later cannot rescue a build already in the store. → see `force-update.md`

**A client several versions behind is told an update is optional, although a release it
skipped was mandatory.** The verdict was computed from the latest release row alone, so
a soft release published after a mandatory one gives every client still older than the
mandatory release a prompt it can dismiss. → see `force-update.md`

### Maintenance mode

**Maintenance is switched on, but some servers keep serving normally for minutes or
hours.** The flag was cached in process memory, so the toggle reached only the process
that handled it. → see `maintenance-mode.md`

**Maintenance is on, yet requests still reach the API — especially while the database is
unreachable.** A gate that calls `next()` when it cannot read the flag fails open, and
the real exposure is the routes that do not touch the database, plus partial writes
during a cutover. → see `maintenance-mode.md`

**Anyone who learns one shared secret can switch the whole product off.** A public
toggle endpoint guarded only by a secret header — no admin session, no rate limit, no
audit line, a plain `===` compare — is one leaked value away from an outage. → see
`maintenance-mode.md`

**Users see "server unreachable" during planned maintenance, or "down for maintenance"
during an ordinary outage.** The client decided from the 503 status alone, although only
the body's machine-readable code separates maintenance from gateway and cold-start
errors. → see `maintenance-mode.md`

### SSO

**Sign-in accepts an ID token that was minted for someone else's app.** When the
client-ID setting is missing, the audience option ends up `undefined`, and both
`google-auth-library`'s `verifyIdToken` and `jsonwebtoken`'s `verify` then skip the
audience check silently instead of failing. → see `sso.md`

**Someone other than the owner can sign in to an account the owner reached through
Google or Apple.** In this pre-account takeover, an attacker registers the victim's
email with a password, and when the owner later signs in with a provider, the backend
links the row by email and marks it verified while the attacker's password still
works. → see `sso.md`

### Sessions and tokens

**Access tokens keep working days or months after logout.** One cause seen in practice
is an unrelated change that drops `expiresIn` from the sign call, so tokens are issued
with no `exp` and logout, password reset and refresh-token revocation can no longer end
them. → see `sessions-and-tokens.md`

**Logout succeeds in the app, but the session is still alive on the server.** Logout
sits behind the normal auth middleware, so once the access token has expired — a tab
left open overnight — the call gets a 401, the client clears its storage anyway, and the
refresh token stays usable for its whole window. → see `sessions-and-tokens.md`; for the
push-token unregister call, which hits the same wall, see `push-and-sessions.md`

**Unblocking or reactivating an account brings back sessions from before the block.**
Block, suspend or deactivate only sets a flag that the per-request check reads, so
re-enabling the account revives every session that was not revoked in the meantime, a
stolen refresh token included. → see `sessions-and-tokens.md`

**A user changes their password because they suspect compromise, and the attacker stays
signed in.** An authenticated password change that only re-hashes revokes nothing, even
where the reset path in the same backend revokes every session. → see
`sessions-and-tokens.md`

**A live access token shows up in browser history or a web server's access log.** An
app-to-web handoff passes the bearer token as a query parameter (`?token=...`), and the
default nginx access log records the full request line. → see `sessions-and-tokens.md`

**Session, refresh-token and OTP tables only ever grow.** Every refresh inserts a row
and no job deletes anything — or a cleanup function exists that nothing schedules, which
does not count as cleanup. → see `data-retention.md`

### OTP and rate limits

**Wrong OTP guesses never add up to a lockout.** The attempt counter is written inside
the request's DB transaction, and the error thrown for the wrong code rolls that
transaction back, so the count never persists. → see `otp.md`

**Anyone who knows an admin's email can set that admin's password.** A change-password
endpoint with no auth takes "some reset OTP for this account was used at some point" as
its only proof — no expiry, no single-use token, and the row is never consumed. → see
`otp.md`

**A phone-verification OTP is always `123456`.** A static OTP was swapped in by
commenting out the generator (`const code = '123456' // generateOTP();`) inside an
unrelated change, with no environment lock at all; the two-lock rule in `security.md`
covers deliberate dev backdoors, not this. → see `otp.md`

**A rate limiter is switched on but never fires.** A limiter raised in a "perf" change
until it is effectively off, under a comment that still states the safe value, or a
check that can never be true against the library's clamped counter
(`remainingPoints < 0`), is a quieter cousin of the commented-out limiter above. → see
`security.md`; the clamped-counter trap is in `multi-client.md`

**`/health` sits behind a rate limiter nobody attached to it, and some routes count
twice against one limit.** A limiter attached with `router.use()` inside a router
mounted at `'/'` runs for every request that falls through that router, and each such
router counts the same request again (`express-rate-limit` v7 reports it as
`ERR_ERL_DOUBLE_COUNT`). → see `api-limits-and-errors.md`

### Push

**A device keeps getting notifications long after its user logged out, was suspended, or
deleted the account.** The pushable-device query checks only device flags and a non-null
token, never a live session or the account's status, so a device whose session expired
or was revoked some other way stays pushable. → see `push-and-sessions.md`

**Healthy devices silently stop getting push after one bad send, or dead tokens are
retried forever.** Deleting a token on any send failure unregisters devices that only
hit a transient error, while matching too narrow a set of error codes leaves dead tokens
in place for good. → see `push-and-sessions.md`, and check its list of permanent error
codes against FCM's current documentation before relying on it.

### Uploads and storage

**Files belonging to other users disappear from the bucket.** An S3 delete is driven by
a column the user can write: a profile field accepts any string or URL, and when it
changes, the old value goes to a delete helper that extracts a key from any host. → see
`storage-and-uploads.md`

**A `.zip` renamed `.png` is accepted and served as an image, or an SVG runs script from
the CDN.** The upload checks the declared MIME type and the file extension, two things
the client controls, and content sniffing at storage time (multer-s3's
`AUTO_CONTENT_TYPE`) only picks the stored Content-Type — it can even promote SVG bytes
declared as PNG to `image/svg+xml`. → see `storage-and-uploads.md`

**A rejected upload still leaves a file behind, or the upload runs before the permission
check.** Upload middleware that runs before the role check, before body validation or
before a count check stores the object first and refuses the request second. → see
`storage-and-uploads.md`

**The bucket fills with files that nothing references.** Replaced avatars and logos
whose old object is never deleted, derived thumbnails left behind with the original
gone, and upload-then-attach flows whose attach step never happens all leave orphans.
→ see `storage-and-uploads.md`

**A private document or recording opens for anyone who has its link.** Stored files are
returned as permanent CDN URLs with no expiry and no authorisation check, and
`acl: 'private'` on the object protects nothing when the CDN can read the whole bucket.
→ see `storage-and-uploads.md`

### Bulk work and queues

**One admin action grows with its recipient list, can time out, or quietly stops
partway.** A loop of sends or enqueues runs inside the request handler — sometimes
inside an open DB transaction — or a fan-out fired after responding, in the API process,
is cut short by a restart. → see `bulk-processing.md`

**Emails sent from a serverless request path go missing without an error.** On Lambda, a
send that is not awaited is frozen when the invocation returns and later fails or never
runs. → see `bulk-processing.md`

**Queue messages are processed twice, dropped without a trace, or pile up in a
dead-letter queue nobody reads.** The usual mistakes are a visibility timeout barely
above the handler's run time, a Lambda handler that returns `batchItemFailures` without
`functionResponseType: ReportBatchItemFailures`, a DLQ with no consumer and no alarm, a
RabbitMQ message acked after its last retry, and an idempotency claim stuck in "sending"
after a crash. → see `bulk-processing.md` for visibility-timeout sizing for pollers and
for Lambda event sources, `ReportBatchItemFailures` and the DLQ policy

**An export opens fine but is missing rows.** The export applies a silent `.limit(cap)`
with no count, no error and no truncation marker, so the file looks complete. → see
`bulk-processing.md`

### Limits, logs and paid APIs

**One request pulls a whole table, or a negative `limit` returns 500.** A list or search
endpoint parses `limit` straight from the query string with no maximum — or with a
validator that is defined but never mounted — so `?limit=100000` gets through and a
negative value reaches Postgres, which rejects it. → see `api-limits-and-errors.md`

**A malformed or oversized request body comes back as a 500 or an HTML error page.** An
error handler that maps everything except the app's own errors to 500 turns
body-parser's `entity.parse.failed` (400) and `entity.too.large` (413) into server
faults. → see `api-limits-and-errors.md`

**Passwords show up in the logs after a request fails validation.** Validation
middleware that runs `console.log(JSON.stringify(error))` on a Joi `ValidationError`
logs the request body with it. → see `observability.md`

**The third-party bill climbs with no matching growth in users.** Per-call-billed APIs —
reverse geocoding, places lookups, LLM completions, voice-call tokens — are reachable
from public routes with no auth, no dedicated limiter, no cache and no budget, so any
caller can spend the account. → see `external-apis.md`

---

### Second factor, devices, connectors and upgrades

**Sign-in codes appear in the application logs.** A leftover `console.log` in the sign-in
service printed every code in plaintext, in every environment, while the database held only
hashes. → see `two-factor-and-devices.md`

**Someone else can stop a person from signing in.** The sign-in limiters key only on the
email being attacked, so ten wrong guesses by anyone lock its owner out. → see
`two-factor-and-devices.md`

**A person told "you can now sign in from that device" is asked for a new code.** The gate
offered self-verification before it consumed the approval an approver had just granted. → see
`two-factor-and-devices.md`

**A copied browser value skips the new-device check.** "Remembered" was matched on the
client's own device id. → see `two-factor-and-devices.md`

**An approver approves a sign-in the owner has already denied.** Ending access did not cancel
the person's pending sign-ins. → see `two-factor-and-devices.md`

**An AI app changed data although writes were never enabled.** Read-only was left to the
connector instead of being enforced by the API. → see `ai-connectors.md`

**Production still runs the old Node after a deploy built with the new one.** pm2 in cluster
mode starts the app on its daemon's Node. → see `runtime-and-dependencies.md`

**`npm audit` is clean, but a dependency has known advisories.** The installed version is a
prerelease, which no advisory range matches. → see `runtime-and-dependencies.md`

**After moving to Express 5, array query parameters arrive as keys named `tag[]`, or the
validator throws.** The query parser defaults to `simple`, and `req.query` is a getter. → see
`runtime-and-dependencies.md`

**ETags and `X-Powered-By` still go out after being switched off.** The routes are mounted
on a sub-app with its own settings. → see `runtime-and-dependencies.md`

## New: Swagger/OpenAPI documentation drift

**An allow-listed set of values gets written down twice, and the two copies quietly
disagree.** A typical shape: a sort or status filter is allow-listed once inside the
validation schema, and the same set of values is written a second time, by hand,
inside the API spec so the documented endpoint shows what it accepts. Both start out
correct. Then a value is added to satisfy a new requirement — someone extends the
validation schema's allow-list, ships it, and the spec is never touched, because
nothing forces it to be. The next person to read the docs sees a spec that no longer
matches what the endpoint actually accepts, in either direction: a value the spec
claims is valid gets rejected by the real validator, or a value the validator now
accepts is missing from the spec entirely and nobody documenting a client integration
knows it exists.

```
// illustrative shape, not a specific file
validationSchema = { status: allow[A, B, C] }
apiSpecEnum      = { status: [A, B, C] }   // written by hand, separately
// A, B, C drift the moment one list is edited and the other is not
```

> **Trap:** treating the validation schema and the API spec as two documents that
> happen to describe the same allow-list. They are one fact written twice, and a fact
> written twice always drifts eventually — not because anyone was careless, but
> because nothing connects an edit to one copy with an edit to the other.

The general fix is to stop hand-maintaining the second copy: generate the spec's enum
from the same source the validation schema itself reads from, at build time or at
spec-generation time, so there is exactly one allow-list and the spec is a projection
of it rather than an independent transcription. Where the spec is authored as a
standalone file rather than generated, treat any allow-listed field in it as a pointer
to the validation schema, not as its own source of truth — and update both in the same
change, not as a follow-up.

> **The failure this prevents:** a client built against the documented spec sends a
> value the spec lists as valid. The real endpoint 400s it, because the validation
> schema's allow-list moved on without the spec. The client's author has no way to
> know this from reading the docs — the docs are wrong, not the client.

**Allow-lists are only one kind of drift.** A spec describes behaviour, paths and
numbers as well as accepted values, and each of those drifts the same way: the code
changes, the spec does not, and nothing connects the two. Three more kinds turned up
in the audit, and each one misleads a different reader — an admin, a mobile developer,
and a client's refresh scheduler.

**Behaviour drift: the spec still describes the old algorithm.** An endpoint's
description spells out how it resolves a result — for a version-check endpoint, "look
up the client's exact release row and apply that row's flag" — and then the code moves
to a different rule, such as comparing versions numerically and using only the latest
row's flag. In the case the audit found, the behaviour change was bundled into an
unrelated commit, so nobody thought to open the spec. Promises drift the same way: a
settings endpoint documented as "changes take effect immediately" while a per-process
cache kept serving the old value for up to a minute on every other process
(`maintenance-mode.md`, "Config caches that claim 'takes effect immediately'").

> **The failure this prevents:** an admin follows the documented resolution order and
> marks an old build's release row as mandatory to block that build. The code no longer
> reads that row, so the block has no effect, and nothing tells the admin it didn't
> work.

**Route drift: the spec documents a path that no longer exists.** A push-token
registration endpoint stayed documented as `POST …/fcm-token` and `DELETE …/fcm-token`
after the real routes had moved to `…/devices`. Client-side docs in two frontends
cited the same dead path, a code comment in one client paraphrased it, and the
documented "remove token" call did not describe the real one either, which left the
token in place. A mobile developer building from the spec gets a 404 on the first call
and has no way to find the right path from the docs.

> **Trap:** assuming a route rename is "just a code change". The spec is a second
> router that nobody runs, so a moved or deleted path stays documented until someone
> removes it by hand.

**Numeric contract drift: the spec advertises a number the server no longer honours.**
Token lifetimes are the dangerous case, because native clients schedule their refresh
from the advertised `expires_in`. A typical shape:

```
// illustrative shape, not a specific file
apiSpecExample  = { expires_in: 86400 }   // written when the access TTL was 24 h
serverResponse  = { expires_in: 0 }       // after a change removed the expiry
issuedToken     = { sub, iat }            // no exp claim at all
```

A client that trusts `0` schedules its refresh immediately; one that trusts the spec
runs a refresh timer the server ignores. Web clients that never read `expires_in` hide
the drift, so it only surfaces on native apps — the readers least able to see the
server's code.

> **Trap:** treating the spec's example values as illustration rather than contract. A
> number a client schedules work from — a token TTL, a refresh window, a retry delay, a
> page-size cap — is part of the API, and it drifts exactly like an enum does when the
> code that sets it changes and the spec does not.

**Catch every kind of drift with contract tests, not with review.** Generating the spec
from the validation schema fixes the allow-list case, but prose, paths and example
numbers cannot be generated from a Joi object. Tests that run the spec against the real
server can check them:

| ✅ Do | ⛔ Don't |
| --- | --- |
| Walk every path in the spec and assert the app has a matching mounted route | Trust that a route rename or removal updated the spec |
| Assert the spec's documented `expires_in` equals the configured TTL (the `exp - iat` check is in `sessions-and-tokens.md`) | Leave TTL examples as hand-typed numbers |
| Turn each documented resolution order into fixtures (an old build behind a mandatory release must get the forced verdict) | Describe an algorithm in prose that no test reads |
| Change the spec in the same PR as the behaviour, and say so in the description | Bundle a behaviour change into an unrelated commit |

**Gate:** recommended check — run the spec-versus-routes test and the token-TTL test in
CI on every change that touches routes, auth or the spec.

---

## New: verify a docs-gating middleware, don't just read it

**A documentation route sits behind an auth middleware in the code, and is reachable
with no credentials anyway.** Route-level protection in this codebase is
order-dependent: a gate only applies to requests that pass through it, which means the
gating middleware has to be registered *before* the docs-serving middleware in the
app's setup, not merely present somewhere in the same file. Reverse that order — mount
the docs middleware first, add the auth check afterwards, or attach it to the wrong
sub-path — and the gate exists in the source, is easy to see in review, and does
nothing at all. Nobody manually testing "is this behind auth" by reading the file
catches this, because the code that reads as protected really did run, in the wrong
position, on the wrong slice of requests.

> **Live bug — do not copy this:** a docs route wrapped in what reads as a protective
> middleware, mounted after the router had already served that path unauthenticated
> for every other method. The auth check was real, was correctly written, and was
> never once reached, because the router had already responded by the time execution
> got to it.

**Confirm a gated docs route is actually gated by making a real unauthenticated
request against it**, not by reading the middleware chain. An `app.use` ordering
mistake, a router mounted twice, or a path pattern that matches the docs route before
the auth middleware's own pattern does are all invisible from the source and
immediately visible from one `curl` with no `Authorization` header. Treat that request
as part of shipping the route, not as an optional check — a 401/403 confirms the gate
is live; a 200 means it is not, regardless of what the code appears to say.

> **The failure this prevents:** an internal API spec — endpoint shapes,
> request/response fields, sometimes example payloads — served to anyone who finds the
> URL, while the code review that approved the route genuinely believed it was behind
> auth.

Recommended check to add: an automated smoke test that hits every docs-serving path
with no credentials and asserts it is refused, run in CI rather than left to manual
verification before each release.

---

## Checklist

- [ ] Before adding a new endpoint's allow-listed values (sort, order, status), update
      the validation schema and the spec together, or generate the spec's enum from
      the schema.
- [ ] Before shipping or reviewing a docs-serving route, make one real unauthenticated
      request against it and confirm it is refused.
- [ ] Before assuming a route is protected because a gate middleware exists in the
      file, confirm that middleware is registered *before* the route it is meant to
      protect.
- [ ] If a symptom looks familiar but isn't in the index above, check `security.md`,
      `design-patterns.md` and `backend-conventions.md` directly before writing it up
      as new.
- [ ] Before writing up a client, session, OTP, push, upload or bulk-work bug as new,
      check the web and mobile index above and the topic file it points to.
- [ ] When an endpoint's behaviour changes (resolution order, caching, "takes effect
      immediately"), update the spec's description in the same change, never in a
      follow-up.
- [ ] When a route is renamed or removed, move or delete its spec path in the same
      change, and keep a CI test that every documented path is actually mounted.
- [ ] Keep a contract test that the `expires_in` the spec advertises equals the
      configured TTL; the `exp - iat` check lives in `sessions-and-tokens.md`.
- [ ] Treat every number a client schedules work from (TTLs, refresh windows, retry
      delays, page-size caps) as contract, not as an example value.
