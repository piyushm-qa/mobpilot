# API limits and errors

The HTTP contract web, native and extension clients depend on: request size, server wait
time, paging, safe retries, the error wire format, caching, and dates on a server in
another zone. Neighbours: client headers, CORS allow-lists and limiter keys in
`multi-client.md`; the CORS, trust-proxy and limiter rules in `security.md`; the envelope
helper and `fail()` in `backend-conventions.md`; maintenance and update responses in
`maintenance-mode.md` and `force-update.md`; third-party timeouts in `external-apis.md`;
purge windows in `data-retention.md`. The client's half is the frontend folder's
`client-contract.md`.

## Request body limits

**Keep the default JSON and urlencoded limit at about 1 MB, and raise it only on routes
that need more.** The backends surveyed follow no policy. Their limits range from the 100 kb
default through 6 MB to 50 MB and 100 MB, and one pairs a 100 kb JSON limit with a 50 MB
urlencoded one. A global 50 MB limit also covers unauthenticated routes. `JSON.parse` of a
body that size runs on the event loop, so one such request stalls the process for everyone.

- **Files go as multipart or direct uploads.** The one exception is small files on a Lambda
  without `binaryMediaTypes`, sent as base64 in JSON within the limits in
  `storage-and-uploads.md` (about 4 MB raw). Batch and import routes get their own larger
  parser, bounded as `bulk-processing.md` describes.
- **On Lambda, the platform rejects a request over about 6 MB before Express runs**,
  so the client gets no envelope and no clean 413. The ceilings and route limits are in
  `storage-and-uploads.md`; clients check size before sending.

> **Trap:** two global `express.json()` calls with different limits. The first to run
> decides for every route, because it marks the body as read; the second is dead code that
> looks like a policy. One backend carried one (since removed), harmless only by ordering.

```ts
// Illustrative shape: one global parser. A route's larger parser (the parser only, not its
// routes) is mounted before it; the first parser to run marks the body as read.
app.use("/api/webhooks", webhookRoutes);            // raw body, see payments.md
app.use("/api/imports", express.json({ limit: "5mb" }));
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));
// … CORS, maintenance gate (maintenance-mode.md), limiters …
app.use("/api/imports", importRoutes);
```

## One error handler for what never reaches a controller

Controllers answer their own errors through `fail()` (`backend-conventions.md`), but a bad
body, a rejected CORS origin and a middleware's `next(err)` fail before any controller.
**Register one 4-argument error handler, last, that answers all of these in the
envelope.** Without it Express sends an HTML page no client can parse.

> **The failure this prevents:** a client received an HTML page for an oversized payload,
> did not recognise it, and resent the same payload three more times. The loop stopped when
> that backend mapped the error to a 413 in the envelope.

| Condition | Status | `meta.code` | Client retries? |
| --- | --- | --- | --- |
| `err.type === "entity.parse.failed"` | 400 | `MALFORMED_BODY` | No |
| `err.type === "entity.too.large"` | 413 | `PAYLOAD_TOO_LARGE` | No; shrink or split |
| `MulterError` `LIMIT_FILE_SIZE` | 413 | `PAYLOAD_TOO_LARGE` | No; shrink the file |
| Other `MulterError` `LIMIT_*`, `fileFilter` rejection (`storage-and-uploads.md`) | 400 | `INVALID_UPLOAD` | No |
| CORS origin rejected | 403 | `ORIGIN_NOT_ALLOWED` | No |
| Unique-constraint violation | 409 | `CONFLICT` | No |
| DB connection error or pool timeout | 503 | `SERVICE_UNAVAILABLE` | Yes, with backoff |
| Any other error with `err.expose === true` and a 4xx `err.status` (the other body-parser errors), logged at `warn` | that status | from a small type map, e.g. `UNSUPPORTED_ENCODING` | No |
| Anything else (no 4xx status) | 500 | `INTERNAL_ERROR` | Only an idempotent request |

- **A rejected CORS origin is a 403, not a 500.** In one backend the `cors` origin callback
  passes an `Error` with no status, so every disallowed-origin probe is a 500 logged at
  `error`, inflating 5xx and the error log.
- **A database outage is never a 4xx.** One backend maps connection and timeout errors to
  400 "Database error": clients never retry, and 5xx monitoring never fires.
- **Never send `err.message` on a 5xx.** One backend echoes "Cannot read properties of
  undefined …" to clients. Log it with the `request_id`, send a fixed message, and log 4xx
  at `warn` or lower (`observability.md`).

> **Live bug — do not copy this:** in one backend at the time of writing, the global
> handler maps everything except its own error class to 500. It ignores the `status` that
> body-parser sets, so malformed JSON and an over-limit body both return 500 "Something
> went wrong". Another backend has no 4-argument handler and returns Express's HTML page.

## The error contract clients rely on

**Every API response carries the envelope, and every error a stable, machine-readable
`meta.code`**: `{ meta: { message, success, status, code }, data }`. `message` is for
people and may be reworded or translated; clients branch on `code`. The reference
`generalResponse` and `fail()` in `backend-conventions.md` omit `code`: add `code` to
`meta`, and have `fail()` pass `error?.code` (the second `createError` argument), falling
back to a fixed code per status. One backend's errors carry codes such as `USER_SUSPENDED`
and `DEVICE_MISMATCH`, but its envelope helper drops them, so native clients compare free
text. Add codes; never rename one.

**Use one code per situation, with one status each.** The handler table above covers what
fails before a controller; this table covers the rest. A backend that already ships codes
keeps its names, because a shipped client depends on them, and maps each row to one of them.

| Situation | Status | `meta.code` |
| --- | --- | --- |
| Missing, invalid, expired or reused token: one code for all (`sessions-and-tokens.md`) | 401 | `UNAUTHENTICATED` |
| Valid token, but the route does not allow its role or scope | 403 | `FORBIDDEN` |
| Guest token on a member-only route | 403 | `GUEST_NOT_ALLOWED` |
| Suspended account, on sign-in or any route | 403 | `ACCOUNT_SUSPENDED` |
| Deleted or deactivated account, on sign-in or any route | 403 | `ACCOUNT_DELETED` |
| SSO sign-in with a verified email but no account, under invite-only or a domain allow-list (`sso.md`) | 403 | `SIGNUP_NOT_ALLOWED` |
| Request fails validation | 400 | `VALIDATION_FAILED` |
| An action needs a value the record lacks, and the user can supply it ("A refusal the user can fix", below) | 400 | `MISSING_REQUIRED_FIELDS`, with `data.fields` |
| The request sends a field this action does not accept | 400 | `UNEXPECTED_FIELDS`, with `data.fields` |
| OTP verify failed: no code, expired, wrong or exhausted, one code for all (`otp.md`). Never 401: verify also runs on signed-in routes, where a 401 would end the session | 400 | `OTP_INVALID` |
| The same `Idempotency-Key` is still running | 409 | `IDEMPOTENCY_IN_PROGRESS` |
| Rate limit or per-principal metered budget exceeded | 429 | `RATE_LIMITED` |
| Maintenance (`maintenance-mode.md`) | 503 | `MAINTENANCE` |
| One feature switched off (including a paid API's kill switch or its exhausted global budget, where `external-apis.md` does not degrade instead), or its provider unreachable (`external-apis.md`, `sso.md`) | 503 + `Retry-After` | `FEATURE_DISABLED`, `PROVIDER_UNAVAILABLE` |
| Build below the minimum (`force-update.md`) | not yet chosen | `UPDATE_REQUIRED` |

**The envelope is not universal yet, so clients must survive a response without it.**
Provider-XML webhook replies, Basic-auth 401s from ops dashboards, the raw OpenAPI JSON and
at least one login path returning a raw 403 with no `meta` all bypass the helper. So do
429s: one backend's omits `meta.success` and `meta.status`, another's is a plain string.

**Gateway errors never pass through the app.** A 502 or 504 from the load balancer or API
gateway arrives with no CORS headers and no envelope, so a browser sees a network error. A
platform throttle surfaces as a gateway 500 with no app log (`bulk-processing.md`). One
serverless backend adds `Access-Control-Allow-Origin` to the gateway's default 4XX/5XX
responses, so a browser can at least read those.

| Answer | What the client does |
| --- | --- |
| 400 / `MISSING_REQUIRED_FIELDS` | Asks for exactly `data.fields` in place (a dialog), then sends the action again with them (the frontend folder's `client-contract.md`) |
| 400, 404, 409 (any other code), 413, 422 | Stops. Shows the error and never resends the same request |
| 401 | The **only** status that ends a session: refresh once, then sign out (`sessions-and-tokens.md`). Except on `/auth/*`, where 401 means wrong credentials or a dead refresh: show the error and never refresh (the frontend folder's `client-contract.md`) |
| 403 | Shows "not allowed" and keeps the session |
| 403 / `ACCOUNT_SUSPENDED`, `ACCOUNT_DELETED` | Shows the account-state screen. The server has already revoked the session (`sessions-and-tokens.md`), so the next refresh gets 401 and ends it |
| 408 (Node's own, no envelope) | Treats it like a network error: retries only an idempotent request or one that carries an `Idempotency-Key` |
| 409 / `IDEMPOTENCY_IN_PROGRESS` | Waits for `Retry-After`, then resends with the same key |
| `UPDATE_REQUIRED`, whatever the status | Shows the update prompt (`force-update.md`) |
| 429 | Never auto-retries a user-initiated auth, OTP or metered call; shows the wait from `Retry-After`. A background read may retry once after `Retry-After`, within the budget |
| 503 / `MAINTENANCE` | Shows the maintenance screen and polls (`maintenance-mode.md`) |
| 503 with the envelope and another code (`FEATURE_DISABLED`, `PROVIDER_UNAVAILABLE`, `SERVICE_UNAVAILABLE`) | Shows that feature as unavailable, honours `Retry-After` and keeps the rest of the app working |
| 502, 504, any 5xx without the envelope (it comes from the gateway), network error | Treats the API as unreachable: backs off and probes. Never reads the body as data, never signs out |
| 500 with the envelope | Retries only GET, PUT and DELETE, or a POST that carries an `Idempotency-Key` |

**Update required: the status is not yet chosen.** `force-update.md` has 426 under review
(verify before relying on it); clients key on `UPDATE_REQUIRED`, never on the status.

- **Send `Retry-After` with every 429 and 503.** One backend sends it on its limiter 429s.
  The header is canonical; `data.retry_after` (`backend-conventions.md`) may mirror it.
- **Clients keep a total retry budget with backoff**, capping attempts and elapsed time per
  user action, not per-call counts that multiply through layers. One extension client
  probes an unreachable backend at 3 s to 30 s backoff and signs out only on 401.
- **One account state gets one status and one code on every endpoint and for every
  audience** (the code table above). In one backend a suspended account gets 401 from the
  middleware but 400 from login, a deleted one gets 403, 400 or 401 by path, and a bad
  refresh token is 401 for members but 400 for partners.

> **Live bug — do not copy this:** in one backend at the time of writing, a guest token on
> a member-only route gets 401 "session expired", so a client that correctly ends the
> session on 401 signs out over a request its token was never allowed to make. A valid
> token whose role or scope the route does not allow (a guest on a member-only route) gets
> 403 with its own code, e.g. `GUEST_NOT_ALLOWED`; a token that fails verification for this
> audience is 401 (`sessions-and-tokens.md`).

## A refusal the user can fix names what to fix

When an action is refused only because the record lacks a value the user could supply (a status
that needs a date, a step that needs a reference number), answer so the client can collect that value
on the spot. Without this the user is sent to the edit form and back.

**One table says what each action needs.** A pure helper holds the rules and answers one question;
the guard that refuses and the dialog that fixes read the same table.

```ts
// helpers/statusRequirements.ts (illustrative)
type Rule = { toStatus: string; fromStatus?: string; types?: readonly string[]; fields: readonly string[] };

// Absent fromStatus or types = any. A future requirement is a row here, never another hard-coded check.
export const STATUS_REQUIREMENT_RULES: readonly Rule[] = [
  { toStatus: "ACTIVE", fields: ["start_date"] },
];

export function requiredFieldsFor(ctx: { fromStatus?: string; toStatus: string; type?: string }): string[] {
  return STATUS_REQUIREMENT_RULES
    .filter((r) => r.toStatus === ctx.toStatus)
    .filter((r) => !r.fromStatus || r.fromStatus === ctx.fromStatus)
    .filter((r) => !r.types || (ctx.type !== undefined && r.types.includes(ctx.type)))
    .flatMap((r) => r.fields);
}
```

Moving an inline guard into the table is a refactor, so prove it changed nothing:
- Test that each rule names exactly what the old guard checked: no narrower record type or source
  status. Either silently stops refusing a move production refuses today.
- Keep the guard in the same place in the order of checks, so permission and lock refusals still
  win. Test that order.

**The refusal carries a code and the field list:** 400, `meta.code: "MISSING_REQUIRED_FIELDS"`,
`data.fields: ["start_date"]`, and a `message` naming the fields in words. The client asks for what
the server named, not for what its own copy of the table says, so stale screen data or an older
bundle still asks for the right field.

**The same endpoint accepts those fields with the action:**
`PUT /records/:id/status { status: "ACTIVE", fields: { start_date: "2026-12-01" } }`.
- **Allowlist `fields` against `requiredFieldsFor` for this exact move,** in the controller, where
  the record's current status is known; a schema validator never sees the record.
- **Refuse an unlisted key** with 400 `UNEXPECTED_FIELDS`; never strip it. A caller that believes a
  write happened is worse off than one that got a 400, and stripping is how a status route becomes
  a general edit endpoint.
- **Write the fields through the service the edit form uses,** with the same options, never a
  direct column update. The edit path also updates linked copies, recalculates what depends on the
  value (schedules, reminders) and applies locks; a column write skips all of it.
- **One database transaction** holds the field write and the status change, so any refusal rolls
  both back.
- **With no `fields`, the request takes exactly the old path.**
- **Document the body and both codes in the API docs in the same change.**

One web app before this change: the guard and its sentence were hard-coded in the service; the
detail page carried a second copy as a warning telling the user to open Edit, save and come back;
the list page had no copy, so the same move from the list showed a generic "Error" toast. The guard
had no test at all.

## Timeouts

**Set all three Node server timeouts explicitly.** None of the backends surveyed sets any
of them, so Node's defaults apply: a 5 s keep-alive and a 300 s request timeout.

```ts
// Illustrative shape. Derive the numbers from the balancer in front of this process.
server.keepAliveTimeout = LB_IDLE_TIMEOUT_MS + 5_000;
server.headersTimeout = server.keepAliveTimeout + 1_000;
server.requestTimeout = Math.max(SLOWEST_REQUEST_RECEIVE_MS, server.headersTimeout);
```

**`keepAliveTimeout` must be above the load balancer's idle timeout.** If Node closes an
idle socket first, the balancer can reuse it as it closes, and the client gets an
intermittent 502 no app log explains; look the idle timeout up per environment.
**`headersTimeout` goes above `keepAliveTimeout`, and `requestTimeout` ≥ `headersTimeout`
covers receiving the slowest legitimate request** — uploads streamed through the process
set that floor. It bounds receiving the request, not handler time; handler time is bounded
by the per-request deadline below. When either expires, Node answers a bare 408 with no
envelope and closes the socket.

**On serverless, the function timeout is at or below the gateway integration timeout**
(29 s by default for a REST API gateway). One serverless backend sets 29 s, another 30 s.
When the gateway gives up first, the client gets a 504 while the function works on and may
still commit; check the integration timeout was raised before relying on more. **Longer
work runs asynchronously:** return a job id, let the client poll, and keep the result until
acknowledged (pending delivery for killed or backgrounded clients: `multi-client.md`).

**Every outbound call inside a request gets a deadline shorter than the client's own
timeout**, or the client retries while the first attempt still runs and the work happens
twice. One backend's user-facing LLM helpers use 6, 15 and 20 s deadlines, none aligned
with what a mobile client waits. Per-provider timeouts and caps: `external-apis.md`.

## Pagination

**Every list, search, autocomplete and dashboard endpoint clamps `page` and `limit`
through one helper, to `page ≥ 1` and `1 ≤ limit ≤ 100`.** That includes POST search
bodies and endpoints with no Joi schema. `backend-conventions.md` records routes that have
no validation middleware, and on those the clamp in the service is the only protection.

```ts
// Illustrative shape of the one clamp helper. Every service calls it.
const MAX_PAGE = 10_000; // deep paging belongs on a cursor
export const resolvePagination = (q: { page?: unknown; limit?: unknown }, max = 100) => {
  const p = Math.trunc(Number(q.page));
  const page = Number.isFinite(p) && p >= 1 ? Math.min(p, MAX_PAGE) : 1;
  const limit = Math.min(max, Math.max(1, Math.trunc(Number(q.limit)) || 20));
  return { page, limit, offset: (page - 1) * limit };
};
```

One backend has this helper, at 12 service call sites. It turns a negative page —
a negative `OFFSET`, which Postgres rejects with a 500 — into the first page, and stops
`?limit=1000000` from reading a whole table. The shape above also bounds `page`, because
`?page=Infinity` or `?page=1e20` would reach the query as an impossible `OFFSET` and return
a 500.

- **Give Joi's `limit` a `.max()` as well as a `.default()`** (`backend-conventions.md`
  asks only for the default): the schema answers 400, the helper is the backstop. Check
  the schema is mounted — one backend defines a `max(100)` list schema no route uses,
  while its controllers `parseInt` the raw query.
- **Paginate and filter in SQL.** One backend's POST search endpoints accept an uncapped
  `limit`, load every matching row and slice the result in memory. `LIMIT` and `OFFSET`
  are bound parameters (`security.md`).

> **Live bug — do not copy this:** in one backend at the time of writing, a user-search
> endpoint with no schema passes `Number(req.query.limit) || 8` straight into the query.
> Any signed-in user can ask for 100 000 rows, and a negative value produces a negative
> `LIMIT` and a 500. A dashboard "recent items" endpoint beside it is also unclamped.

**Feeds use a compound cursor, not an offset**, because new rows shift an offset window and
a scrolling client sees duplicates or gaps. One backend documents the pattern: a
`(created_at, id)` cursor with both halves required (a partial cursor means the first
page), a sort tiebreak that matches it, and `has_more` from fetching `limit + 1` rows,
never from `rows.length === limit`. In SQL that is `ORDER BY created_at DESC, id DESC`
with `WHERE (created_at, id) < (:created_at, :id)`. **Encode the cursor's `created_at`
exactly as stored:** select it as `created_at::text`, or keep the column at millisecond
precision (`timestamptz(3)`), and never round-trip it through `Date`, which drops the
microseconds Postgres keeps and silently skips rows in the gap.

**Every paged endpoint returns the same pagination block.** One backend returns `totalPage`
in 76 places, `totalPages` in 74 and `total_pages` in one: three client parsers for one
concept. Emit one shape from the helper, for example `{ page, limit, total, total_pages }`
or, for cursors, `{ limit, next_cursor, has_more }`.

| ✅ Do | ⛔ Don't |
| --- | --- |
| `resolvePagination(req.query)` in the service | `Number(req.query.limit) \|\| 8` in a controller |
| `limit: Joi.number().integer().min(1).max(100).default(20)` | `limit: Joi.number().integer().min(1).optional()` |
| `LIMIT :limit OFFSET :offset` in the query | `rows.slice((page - 1) * limit, page * limit)` |

**Gate:** recommended check. Searching `src/` should find no `req.query.limit` or
`req.body.limit` outside the helper, and no `limit: Joi.number()` without `.max(`.

## Idempotency for retried writes

A mobile network can lose the response after the server commits; the retry then creates a
second order, message or charge. No backend surveyed accepts a client idempotency key —
the only keys go outbound to a payment provider (`payments.md`). One extension client
retries any method, POST included, twice on a network error; one backend creates a second
order on a retry after a timeout; another duplicates a chat message retried over REST or
the socket.

**Accept an `Idempotency-Key` header on every non-idempotent POST.**

- Store `(principal, key, request_hash, status, locked_until, response)` under a **unique
  constraint on `(principal, key)`**. Scope keys by a non-null principal: the user id, or on
  anonymous routes (sign-up, guest session, OTP send) the device id or a hash of the IP.
  Postgres treats NULLs as distinct, so a key stored with a NULL `user_id` is never
  deduplicated; where the principal can be NULL, declare the constraint
  `UNIQUE NULLS NOT DISTINCT` (PostgreSQL 15+).
- **Claim** the key with `INSERT … ON CONFLICT DO NOTHING`, committed on its own before any
  work starts, with `status = 'in_progress'` and `locked_until = now() + <max request time>`.
- **Replay** the stored status and body when the same key arrives with the same hash and
  `status = 'done'`. **Reject** a matching key with a different hash (422). While the first
  request is still running, answer 409 with `meta.code` `IDEMPOTENCY_IN_PROGRESS` and
  `Retry-After: 1`.
- **Take over a stale claim.** A retry that finds an `in_progress` row past `locked_until`
  claims it with `UPDATE … SET locked_until = … WHERE principal = $1 AND key = $2 AND
  status = 'in_progress' AND locked_until < now()` and, if a row changed, runs the work
  again. Without this, a
  crash between claim and completion leaves the key answering 409 for the rest of its life.
- The work, the stored response and `status = 'done'` commit in one transaction, so a crash
  cannot leave the write committed with the key unanswered. That covers database writes
  only: a provider call inside the work carries its own idempotency key
  (`bulk-processing.md`).
- Honour and keep keys for the window `data-retention.md` sets for inbound
  `Idempotency-Key`; it must exceed any client's retry budget. A chat send can use a
  client-generated message id instead.
- **Clients generate one UUID per user action** and resend it unchanged on every retry of
  that action; a new key only when the body changes.

**Enforce invariants with a partial unique index, not check-then-insert.** Under the
default READ COMMITTED isolation, two concurrent requests can both find no row and both
insert. One backend creates a partner subscription this way, so a double submit leaves
duplicate rows. The same backend gets it right elsewhere, with unique indexes on
provider resource ids and guards that ignore updates to a row that is already final.

```sql
-- Illustrative shape: at most one live membership per account.
-- On the unique violation, answer 409 or return the existing row.
CREATE UNIQUE INDEX uq_memberships_live ON memberships (account_id)
  WHERE status IN ('pending', 'active');
```

## Caching of sensitive responses

**Send `Cache-Control: no-store` on every GET that returns personal or sensitive data, and
on every generated document.** Express adds an `ETag` to every JSON response, so without
`no-store` the browser keeps the body in its disk cache, where history, back/forward and a
reopened tab can show it again after sign-out, and anyone with the device can read it. One
backend sets `no-store` on its device-confirmation context and a generated PDF preview for
this reason. Safer still: set it on authenticated API routers and opt specific public GETs
back in.

**Serve the SPA's `index.html` with `no-cache` and its content-hashed assets as
`immutable`.** In one backend a cacheable shell kept loading old bundles against a new API
after a deploy. Set these headers on the production host itself, not only in the
container's nginx config.

## Mounting rate limiters

**Attach a limiter to a route, or to a router mounted under its own prefix. Never put
`router.use(limiter)` inside a router mounted at `/`.** Express runs that middleware for
every request passing through the router, matched or not. In one backend three public
content routers are mounted at `/`, each calling `router.use(publicLimiter)` on the same
instance: later routers' routes count two or three times, and everything that falls
through — every 404, and the health check `backend-bugs.md` says must not be limited —
counts three times. `express-rate-limit` v7 flags this at runtime as
`ERR_ERL_DOUBLE_COUNT`. The router-level `.use()` in `backend-conventions.md` is fine for a
prefixed router. Keys and carrier NAT: `multi-client.md`; stores and trust proxy:
`security.md`.

| ✅ Do | ⛔ Don't |
| --- | --- |
| `router.get("/items", publicLimiter, handler)` | `router.use(publicLimiter)` in a router mounted by `app.use("/", router)` |
| `app.use("/api/content", publicLimiter, contentRouter)` | Three `/`-mounted routers sharing one limiter |
| `/health` mounted first (`backend-conventions.md`) | `/health` registered after the limiters |

**Gate:** recommended check. An `ERR_ERL_DOUBLE_COUNT` warning in test output fails the
build (it fires on the first double-counted request, so a test must hit a route behind two
`/`-mounted routers), and so does any `router.use(...Limiter)` in a router mounted at `/`.

## Time zones and dates

**Set `TZ=UTC` explicitly on every host, container and process-manager block.** One backend
sets it nowhere — not in the process-manager config, Dockerfiles or manifests. Its
non-production pods run UTC, but the production host's zone is not visible in the repo, so
one schedule can fire at a different instant per environment.

**Never pass a date-only string through `new Date()` and then format it locally** (column
types: `database-conventions.md`): `new Date("2026-03-01")` is midnight UTC and prints as
the previous day anywhere west of UTC. One backend printed a date a day early this way and
now formats `DATEONLY` values from their digits.

**Format instants with `Intl` and an explicit `timeZone`.** One backend's exports take the
viewer's IANA zone from the client (`?tz=`), fall back to UTC on an invalid zone instead of
a 500, and build spreadsheet cells with `Date.UTC` because the library serialises in UTC.
**Pass node-cron's `timezone` option on every schedule:** one backend's in-process registry
passes `timezone: "UTC"` (though that runner is not the one deployed); two others pass
nothing and follow the host or container clock.

**Compute business periods in the market's zone, from one named setting.** One backend
decides "starts today" with `new Date().toISOString().slice(0, 10)` — a UTC date — for a
business on US Eastern time; another sets monthly and yearly ranking boundaries with
server-local `setDate(1)` and `new Date(year, 0, 1)`. Keep the zone in one constant or
company setting, as one backend already does for a document stamp.

> **Trap:** Joi's `.isoDate()` rewrites a date-only value into a full ISO timestamp. In one
> backend a service then appended `" 00:00:00"` and produced an invalid timestamp, so every
> date-filtered report returned 500 in production. Build day bounds with a
> `startOfDay`/`endOfDay` helper, never by joining strings.

| ✅ Do | ⛔ Don't |
| --- | --- |
| Format the `YYYY-MM-DD` digits directly | `new Date(row.due_on).toLocaleDateString()` on a `DATEONLY` |
| `Intl.DateTimeFormat("en-CA", { timeZone: MARKET_TZ }).format(new Date())` | `new Date().toISOString().slice(0, 10)` as the business "today" |
| `cron.schedule("0 8 * * *", job, { timezone: MARKET_TZ })` | `cron.schedule("0 8 * * *", job)` |
| `startOfDay(date, MARKET_TZ)` | `` `${date} 00:00:00` `` |

**Gate:** recommended check. Searching `src/` should find no `cron.schedule(` call without
`timezone`, no `toISOString().slice(0, 10)` and no `00:00:00` literal.

## Checklist

- [ ] The default body limit is about 1 MB, larger limits are per route (only the parser is mounted early, never the routes), and files use multipart or direct upload. On Lambda, limits stay a little under the ~6 MB invoke ceiling and clients check size before sending.
- [ ] A 4-argument handler, registered last, maps `entity.parse.failed` to 400, `entity.too.large` to 413 and every other 4xx body-parser error to its own status, in the envelope.
- [ ] A rejected CORS origin gets 403. A DB connection error gets 503, never a 4xx. No 5xx carries `err.message` or HTML.
- [ ] Every error carries a stable `meta.code` from the code table, and `fail()` forwards it. Every 429 and 503 carries `Retry-After`.
- [ ] Each account state has one status and one code everywhere. A disallowed role or scope gets 403, not 401.
- [ ] A refusal the user can fix is 400 `MISSING_REQUIRED_FIELDS` with `data.fields`, read from one requirements table; the same endpoint accepts those fields, allowlisted per move (an unlisted key is refused with `UNEXPECTED_FIELDS`), written through the edit path in one transaction.
- [ ] Clients sign out only on 401, and never refresh on `/auth/*`. They treat any other 4xx as final except 429 and 409 `IDEMPOTENCY_IN_PROGRESS`, treat 502/504 and envelope-less 5xx as unreachable, and retry within a total budget.
- [ ] `keepAliveTimeout` is above the balancer's idle timeout, `headersTimeout` is above that, and `requestTimeout` ≥ `headersTimeout` is set.
- [ ] The Lambda timeout is at or below the gateway integration timeout, longer work runs asynchronously with acknowledged delivery, and every outbound deadline is shorter than the client's timeout (`external-apis.md`).
- [ ] Every list, search, autocomplete and dashboard endpoint uses the clamp helper (which bounds `page` too), and every Joi `limit` has `.max()`.
- [ ] Pagination runs in SQL. Feeds use a `(created_at, id)` cursor encoded at stored precision, and there is one pagination block shape.
- [ ] Every non-idempotent POST accepts `Idempotency-Key`. Keys sit under a unique constraint on a non-null principal, a claim carries a lease that a retry can take over, and a key replays only for a matching body.
- [ ] A "one live row per X" rule is enforced by a partial unique index, not by check-then-insert.
- [ ] Sensitive GETs and documents send `no-store`; the SPA's `index.html` is `no-cache` and hashed assets `immutable`. No router mounted at `/` calls `router.use(limiter)`.
- [ ] Every host runs with `TZ=UTC`, and no date-only string goes through `new Date()` into local formatting.
- [ ] Formatting uses `Intl` with an explicit `timeZone`, every `cron.schedule` passes `timezone`, and business periods use the market's zone.
