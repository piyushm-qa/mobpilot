# Maintenance mode and runtime switches

This file covers putting production into maintenance and out again: where the flag lives, what a
gated request gets back, which routes stay open, what happens when the flag cannot be read, and
how the one toggle endpoint is protected. The second half covers kill switches, staged feature
flags, defaults for old clients, and the per-process config caches in front of all of them.
Elsewhere: the minimum-version gate and public check endpoint (`force-update.md`), the general
error contract (`api-limits-and-errors.md`), client headers and CORS (`multi-client.md`), the
socket handshake (`realtime.md`), webhook signatures (`security.md`, `payments.md`), bulk silent
options (`bulk-processing.md`) and retention windows (`data-retention.md`).

**Maintenance is a server-side gate, not a hint to well-behaved clients.** With the flag on, every
gated HTTP route answers with the contract below, the exempt routes keep working, new socket
connections are refused, and web front ends show a maintenance screen.

> **The failure this prevents:** one backend kept the flag only as a value inside its mobile
> version-check response, with no middleware behind it. With the flag on, every route, webhook,
> socket and web front end stayed open; maintenance was only as real as the app made it.

---

## Where the state lives

**Keep the flag in a shared store (a database singleton row or a Redis key), never only in
process memory.** A value in one process's memory never reaches a second process or container.

**Give the singleton a fixed key and write it with an upsert on that key.** Reading "the first
row" and creating one when missing lets concurrent cold starts insert duplicates, after which
writer and readers agree only by accident of natural order.

```ts
// Illustrative: one fixed key, unique index on `key`. Postgres: INSERT ... ON CONFLICT (key) DO UPDATE.
await Setting.findOneAndUpdate({ key: "maintenance" },
  { $set: { enabled, message, ends_at, scope, updated_by: actor.id } }, { upsert: true, new: true });
```

The row holds `enabled`, `message`, a nullable UTC `ends_at`, `updated_by`, `updated_at` and an
optional `scope` (`member` | `partner` | null for both), matched on the URL's audience prefix.

**Cache it per process for 15–30 s at most, and state that window in the admin UI and the toggle
response.** One serverless backend re-reads its row at most every 15 s per container. Before that
it cached the flag per instance for three hours, so a toggle could reach other containers up to
three hours late. **Before starting the risky work, wait out the stated window plus the longest
in-flight request.**

**Do not use pub/sub invalidation on Lambda.** Lambda freezes a container's event loop between
invocations, so a subscriber misses messages published meanwhile; that is why that backend chose
the short TTL. `databases.md` records that Redis is not used as a bus here either.

**Invalidate after commit, never inside the transaction.** Cleared before commit, the cache can be
refilled by a concurrent read with the old value, which then lives for a full TTL. **Seed with an
atomic insert-if-absent on the fixed key** (`ON CONFLICT (key) DO NOTHING` / `$setOnInsert`),
never an upsert that sets values, or every seed run resets the operator's live setting
(`database-conventions.md`, 'Seeder template').

## The response contract

**Answer every gated request with 503, a `Retry-After` header, and the machine-readable code
`MAINTENANCE`, plus `message` and `ends_at`.** The code goes where `api-limits-and-errors.md` puts
every error code. This illustrative body assumes `meta.code`:

```http
HTTP/1.1 503 Service Unavailable
Retry-After: 1800

{ "meta": { "success": false, "status": 503, "code": "MAINTENANCE", "message": "Back shortly." },
  "data": { "message": "Back shortly.", "ends_at": "2030-01-01T02:30:00Z" } }
```

`Retry-After` is the seconds until `ends_at` (or an HTTP date). When `ends_at` is null or past,
send a short fixed value so clients re-check the status probe. A hard-coded `"30 minutes"` string
in the body, with no header and no end time behind it, is not a contract.

**The code is the only thing that separates maintenance from any other 503**, because a gateway
or a cold start can put a 503 in front of the client too, without an envelope. Client handling
(parse a fetch body before checking the code, never read the exempt probe's 200 as "all good",
show `message` and `ends_at`) is in the frontend folder's `client-contract.md`.

## Routes that stay open

| Route | Why it is exempt |
| --- | --- |
| Liveness health (and readiness) | A monitor or orchestrator reads 503 as "down" (`observability.md`) |
| Public status / config probe | Clients learn the state here; update fields: `force-update.md` |
| Admin auth and the toggle | Otherwise nobody can switch maintenance off |
| Payment, store and SMS webhooks | Provider events keep reconciling during the window |

**Mount the exempt routes before the gate, and keep the gate's skip-list short.** One serverless
backend mounts payment webhooks ahead of its gate and skips the status probe and admin prefixes;
a production cutover ran that way with webhooks unaffected. Exempting the whole admin API is a
product choice, since admin writes mid-cutover carry the same risk as anyone's.

**For a database cutover, decide what the exempt routes do.** Either let webhooks fail with 5xx so
the provider retries after the window (only where that provider retries), or accept that they
write mid-cutover. Readiness must not fail on the dependency the planned window takes down
(`observability.md`), or the load balancer drops every instance, clients get envelope-less
gateway 503s, and nobody can reach the toggle.

```ts
// Illustrative mount order.
app.get("/health/live", live);                // before everything
app.use("/api/webhooks", webhookRoutes);      // before the gate (raw body: payments.md)
app.use("/api", maintenanceGate({ skip: [
  "/member/app/config", "/partner/app/config",               // the check path: force-update.md
  "/admin/auth", "/admin/ops"] }));
app.use("/api", routes);
```

> **Live bug — do not copy this:** in one backend at the time of writing, the public health routes
> sit behind the gate and return the maintenance 503 for the whole window, so an uptime monitor
> pointed at them would report an outage.

**Test the exemptions and the 503 shape, not just the toggle controller.** The required cases are
the 'Maintenance gate' row in `testing.md`.

```ts
// Illustrative (supertest-style); conventions in testing.md.
beforeAll(() => setMaintenance({ enabled: true, ends_at: null }));   // or stub the flag reader
it.each([["get", "/health/live"], ["get", "/api/member/app/config"], ["post", "/api/webhooks/payments"]])(
  "%s %s is not gated", async (m, p) => expect((await request(app)[m](p)).status).not.toBe(503));
it("a member route gets the contract", async () => {
  const res = await request(app).get("/api/member/profile");
  expect([res.status, res.body.meta.code, !!res.headers["retry-after"]]).toEqual([503, "MAINTENANCE", true]);
});
it("a flag-read error does what the gate's written choice says", async () => {
  clearFlagCache();
  jest.spyOn(flagStore, "read").mockRejectedValueOnce(new Error("store down"));
  expect((await request(app).get("/api/member/profile")).status).toBe(503);   // fail-closed here
});
```

## Sockets and web front ends

**Reject socket handshakes while the flag is on**, in `io.use(...)` ahead of auth (`realtime.md`),
with an error naming `MAINTENANCE` so clients can tell it from an auth failure. That does not
touch sockets already connected: decide whether switching on disconnects them, and write it down.

**Give each web SPA a maintenance page the web tier can serve without the API or the bundle:** a
static `maintenance.html` (`Cache-Control: no-store`) behind a web-server switch (for example
`if (-f $document_root/maintenance.on) { return 503; }` plus `error_page 503 /maintenance.html`),
or `proxy_intercept_errors on` with `error_page 502 503 504` where nginx proxies the API. A host
that only serves the SPA never sees the API's 503, so the SPA must also route 503 + `MAINTENANCE`
to its own screen (the frontend folder's `client-contract.md`).

## When the flag cannot be read

**Decide fail-open or fail-closed explicitly, write it next to the gate, and test it.** A bare
`try/catch` almost always gives you fail-open by default.

| Choice | On a read error | Choose it when | Cost |
| --- | --- | --- | --- |
| Fail open | serve the request | the flag is informational | traffic flows in the window meant to stop it |
| Fail closed | send the maintenance contract | the window protects data (a DB cutover) | a flag-store blip looks like maintenance |
| Last known value | keep the cached value past its TTL while the store is unreachable; use the open/closed default only when nothing is cached | most cutovers | a flag changed during the outage is not seen until the store returns |

> **The failure this prevents:** one serverless backend's gate calls `next()` when the row cannot
> be read, so once its 15 s cache expires, traffic flows with maintenance on, and it used
> maintenance for a database cutover. The exposure is routes that need no database and partial
> writes mid-cutover. Another backend reads a malformed stored value as "off"; reject it on write.

## Protecting the toggle

**Only one protected endpoint can change the flag.** Postman calls it directly; where a product has
an admin panel, the panel is just another client of it. Keep no second path.

- **An admin JWT with the highest admin role**, not any active admin (`security-audit-playbook.md` §9).
- **Plus a separate per-environment break-glass secret in a header**, so a stolen admin session
  alone cannot switch the product off. One backend's panel asks for it in a password-style field
  reading "the maintenance code, not your password". Allow the header in CORS (`multi-client.md`).
- **SHA-256 both sides, compare with `timingSafeEqual`, fail closed when unset** (`security.md`
  'Webhooks'). Equal-length digests stop a length mismatch leaking; never reuse the JWT secret.
- **Optionally interlock the environment:** a body `target` other than the server's `NODE_ENV` gets
  409, so a request saved for DEV cannot hit production. This needs a distinct `NODE_ENV` per
  environment; where staging also runs `production`, compare against a dedicated
  per-environment name instead.
- **A typed schema:** boolean `enabled`, capped `message`, nullable future `ends_at`, a `scope`
  enum and `target`. Unknown keys are rejected on this route, a deliberate exception to the
  `stripUnknown` convention (`security.md`): a mistyped key on a kill switch must fail loudly.
- **A rate limit, as for login.** Secret-guarded ops endpoints belong on `security.md`'s must-limit list.
- **Audit every attempt.** On success, write the row (actor from the token, old and new values,
  IP via `trust proxy`, `security.md`) in the same transaction as the change. On rejection, write
  it in its own insert outside any transaction (actor if known, outcome, IP). Never store the
  presented secret. Retention for these rows: `data-retention.md`.

```ts
// Illustrative break-glass middleware, after admin auth + role. Every reject() also writes
// its own audit row, outside any transaction.
const digest = (s: string) => createHash("sha256").update(s, "utf8").digest();
export const requireBreakGlass = (req, res, next) => {
  const expected = process.env.MAINTENANCE_BREAK_GLASS_KEY;   // distinct per environment
  if (!expected) return reject(res, 500, "INTERNAL_ERROR");    // unset = misconfiguration → closed, never open
  const presented = req.get("X-Maintenance-Key") ?? "";
  if (!timingSafeEqual(digest(presented), digest(expected))) return reject(res, 403, "FORBIDDEN");
  if (req.body?.target !== process.env.NODE_ENV) return reject(res, 409, "WRONG_ENVIRONMENT"); // or a per-env name
  next();
};
```

```http
# Illustrative Postman request. Values come from a Postman environment per server environment.
POST {{baseUrl}}/api/admin/ops/maintenance
Authorization: Bearer {{adminAccessToken}}
X-Maintenance-Key: {{maintenanceKey}}
Content-Type: application/json

{ "enabled": true, "message": "Back shortly.", "ends_at": "2030-01-01T02:30:00Z", "target": "production" }
```

It answers 200 with the new state and its propagation window; 401/403 for a missing token, wrong
role or wrong key; 409 for a wrong `target`; 429 when limited; 500 `INTERNAL_ERROR` if no key is
set, because that is a server misconfiguration, not a pause (`api-limits-and-errors.md`).

> **Trap:** a public toggle guarded only by a shared secret (an `===` compare, no JWT, no limit,
> nothing logged, `updated_by` hard-coded) kept beside a protected admin toggle, with the runbook
> pointing at the weak one. Delete the second path and fix the runbook together.

> **Trap:** the break-glass value in a tracked deploy file, runbook or note. Store it like any other
> secret (`security.md`, 'Where secrets actually live'), quoted if numeric (`deployment.md`,
> 'Secrets rotation mechanics').

| ✅ Do | ⛔ Don't |
| --- | --- |
| `timingSafeEqual(sha256(a), sha256(b))` | `presented === process.env.KEY` |
| key unset → reject | key unset → skip the check |
| JWT + role + key + limiter + audit on one route | a secret-only public toggle beside the admin one |

**Gate:** recommended check. A CI grep fails on `===` or `!==` against a secret-named env value
under `src/middlewares`, and the exemption test above runs in the suite.

**The public probe returns only `enabled`, `message` and `ends_at` (plus `force-update.md`'s fields
if they share it), never `updated_by` or any operator field** (`security.md` 'Data exposure').

> **The failure this prevents:** a public status endpoint and the gate fill one cache key with
> different shapes. When the status path fills it last, the unauthenticated response carries the
> email of the admin who flipped the switch.

---

## Other runtime switches

### Kill switches

**Exempt essential messages.** A switch that stops outbound mail must still send the login code
and the password reset (`otp.md`), or an ops action locks users out; the reference one does.

**Return a visible "suppressed" result.** That switch returns `{ queued: false, userMessage }`,
which the caller turns into a 2xx with a warning. Only the literal `false` (any case) disables it,
so a typo or a blank leaves mail on. **Log a greppable line on every suppression** so it can be
probed.

**A global switch is blunt:** bulk paths need a per-operation silent option (`bulk-processing.md`,
'Ops backfills, silence and coalescing').

### Staged feature flags

**Roll out risky enforcement as `off | shadow | enforce`, never straight to `enforce`.** Shadow
logs the decision without acting on it; one backend rolled out device approval this way.

**Document flags that only work as a pair side by side, and check the combination at boot.** In
that rollout, a flag accepting tokens minted without the new ID claim only works with shadow mode.

> **Live bug — do not copy this:** in one backend at the time of writing, an hourly cron honours a
> feature flag but the API-side checks are commented out, so the endpoints ignore it. Its seeder
> also upserts `is_enabled = true`, re-enabling a switched-off flag on every run.

### Defaults that match old clients

**Default a new remote-config flag to today's behaviour**, so switching it on is the explicit
change, and have clients treat a missing flag as that default (`multi-client.md`, 'Old builds in
the field'). **Roll remote-config changes out by deterministic hash bucket, with an immutable
revision log and monotonic versions**, as one extension backend does.

### Config caches that claim "takes effect immediately"

**Every admin screen, API description and toggle response states the real propagation window.**

| Where the value lives | How a change reaches every process | Honest claim |
| --- | --- | --- |
| Shared row or key behind a per-process cache of T s | each process re-reads within T | "within T seconds" |
| Shared row or key, read on every request | the next request | "immediately" |

> **Live bug — do not copy this:** in one backend at the time of writing, platform settings
> (maintenance included) sit in a 60 s per-process cache that the admin write clears only in its
> own process, and before commit. Its API docs still say changes "take effect immediately".

When a value in an env block, manifest, `serverless.yml` or secrets store becomes live:
`deployment.md`, 'Secrets rotation mechanics'. Listing every place a flag lives, and
`--update-env`: `deployment.md`, 'Environment separation'.

## Checklist

- [ ] The flag is in a shared store under a fixed key, upserted on that key, seeded insert-if-absent
- [ ] Per-process cache ≤ 15–30 s, cleared after commit, window shown; no pub/sub on Lambda
- [ ] A cutover starts only after that window plus the longest in-flight request; webhook behaviour
      is decided, and readiness does not fail on the dependency being cut over
- [ ] Gated requests get 503 + `Retry-After` + code `MAINTENANCE` + `message` + `ends_at`
- [ ] Health, status probe, admin auth + toggle and webhooks bypass the gate, and a test asserts it
- [ ] Socket handshakes are refused while on; each web SPA has a web-tier maintenance page and
      routes 503 + `MAINTENANCE` to its own screen
- [ ] The fail-open, fail-closed or last-known-value choice is explicit, written down and tested
- [ ] One toggle endpoint: admin JWT + highest role + per-environment break-glass header
- [ ] The secret: SHA-256 + `timingSafeEqual`, closed when unset, stored like any other secret
- [ ] The toggle is schema-validated and rate-limited; successes are audited in the change's
      transaction, rejections in their own insert outside it
- [ ] The public probe returns an allow-listed shape with no operator fields
- [ ] Kill switches exempt OTP and password-reset mail and return a visible "suppressed" result
- [ ] Enforcement goes `off → shadow → enforce`; pairs documented; defaults match old clients
- [ ] Every propagation claim matches the table; no "immediately" in front of a cache
