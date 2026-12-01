# Design patterns

The patterns this codebase actually uses, and when to reach for each. Grounded in the
existing code — not a GoF catalogue. If a pattern is not here, it is probably not used
here, and introducing it is a Phase 4 R&D decision, not an implementation detail.

Line references are from the reference repo unless noted.

---

## Layered architecture

`routes → controllers → services → repositories → models`

The canonical controller extracts `req.user`, calls **one** service, returns **one**
`generalResponse`, and exits through `fail(res, error)`. No business logic. 33 of 37
controllers in the reference repo follow this exactly.

**The service is always the layer that owns rules.** Reach for this on every feature.

Another repo has no `fail()`: most of its controllers open the Sequelize transaction in a
per-controller `withTransaction` wrapper and pass it to the service. The rollback trap
this creates is in `backend-conventions.md` (Controllers).

## Repository — fixed thin pass-throughs

Eight functions per model, each a direct `Model.x({...args})`. Zero `Op.` and zero raw
SQL across the reference repo's repositories.

The point: models are never imported ad hoc into services, and the where-clause stays in
the service where the business rule lives.

New model → generate the same set. **Do not invent a ninth function** — compose in the
service.

> **Violation to avoid:** one repo runs `db.sequelize.query(...)` inside a repository
> (`MessageRepository.ts:61`). A query builder has leaked into the pass-through layer.
> Do not copy it.

## Facade — the queue producer

`utils/queueConfig.ts:32-46`. `addQueue` wraps `getQueue(name).add(...)`, then writes the
`queue_logs` audit row, and swallows enqueue failure by returning `null`.

The file header states the reason: it keeps the same exported shape the RabbitMQ version
had, so no call site changed when the backend did.

**Always call `queue.addQueue(...)`. Never BullMQ directly** — that bypasses the audit row.

## Singleton / lazy-init holder

The house idiom, four instances, one shape — `let x = null; get() => x ??= make()`:

| Where | What |
| --- | --- |
| `queues/index.ts:34,38` | `Map` registry + `getQueue` |
| `helpers/sendEmail.ts:19-38` | pooled nodemailer transporter |
| `services/notification/pushService.ts:36-57` | `app()`, guarded by `isFirebaseConfigured()` |
| `sockets/io.ts:8-14` (another repo) | `setIo`/`getIo`, existing **to avoid an import cycle** |

The justification is written verbatim in two of them: at module load it would run on
every process that merely imports the file — *including migrations and seeders, which
have no business holding credentials*.

**Reach for it for any SDK client.**

## Strategy — the strongest pattern here

Used three times with an identical shape. This is what you reach for when a capability
is partner-swappable.

**SMS** — interface in `utils/sms/types.ts:43-69` (`provider`, `isConfigured()`, optional
`verify()`, `send()`); selection in `utils/sms/index.ts:23-26`:

```ts
const registry: Record<SmsProviderName, SmsClient> = {
  sns: snsClient,
  twilio: twilioClient,
};
```

The house rule is stated in `types.ts:12`: **"Adding a third provider is a new file plus
one line in index.ts."**

Config state is a **four-state discriminated union**, not a boolean:

```ts
export type SmsState =
  | { state: "off"; provider: null; client: null; reason: string }
  | { state: "unknown_provider"; provider: string; client: null; reason: string }
  | { state: "incomplete"; provider: SmsProviderName; client: null; reason: string }
  | { state: "ready"; provider: SmsProviderName; client: SmsClient; reason: null };
```

Deliberately — `off` is a choice, `unknown_provider` is a typo somebody must fix, and
`incomplete` is a half-finished environment. A health report that collapses them to
"SMS: down" tells nobody which they are looking at. Note it is **silent**: the describe
function has no side effects so a health probe does not fill the log.

**OTP channel** — `services/otp/channels/index.ts:12-25`, `getSender(channel)` keyed on
the database CHECK constraint values, **throwing** rather than yielding `undefined.send`.

**Detector** (another repo) — `getDetector()` on an env var, **degrading to the local
implementation** when the remote is unconfigured, warning **once** via a flag rather than
per job.

Both strategy families pair the interface with `isConfigured()` **checked before any
database row is written** — that is what stops a burnt OTP quota.

## Adapter

`utils/sms/snsClient.ts` and `twilioClient.ts` each wrap a partner SDK behind `SmsClient`,
normalising to `{ message_id, provider }`. `twilioClient.ts:20-26` uses a lazy
`require("twilio")` so the unselected SDK is never loaded.

An older, uninterfaced form of the same idea exists in another repo's payment helpers —
functional, but harder to swap. Prefer the interfaced form.

## Builder

`utils/fcm.ts:11-21`, `buildFcmMessage({token, title, body, data, provider})` returning
`admin.messaging.Message`.

It encodes a real bug fix: `isWeb` drops the top-level `notification` block for web,
because Firebase's service worker *and* the app's own handler both displayed it — two
popups per event.

**Always build FCM payloads here**, never inline.

## Observer / pub-sub

**Event catalogue** — `services/notification/events.ts`, one function per business event
(`notifyNewOrderToMember`, `notifyOrderDecisionToPartner`, ...), each wrapped in `safely()`.

Two invariants, stated in the file header and both load-bearing:

1. Called **after commit, never inside the transaction.**
2. They **cannot throw.**

The accepted cost is explicit: a notification can be lost in the commit→notify gap. That
is a deliberate trade, not an oversight.

**Invariant 1 covers every side effect a rollback cannot undo**, not only notify calls:
S3 deletes (`storage-and-uploads.md`) and enqueued jobs and fan-out notification rows
(`bulk-processing.md`).

**Socket events** — another repo's `sockets/chatGateway.ts`, with room naming centralised
in `io.ts:17-21`.

> **There is no `EventEmitter` anywhere** except one repo's RabbitMQ config. Do not
> introduce one. Add a function to `events.ts`.

## Template Method — shared seeder helpers

`seeders/_helpers.ts` exposes two, and **choosing between them is a real decision**:

| Helper | For | Why |
| --- | --- | --- |
| `upsert(model, keyFields, rows)` | platform-owned reference data — statuses, permissions, templates | the platform owns the values, so re-asserting them is correct |
| `seedIfMissing(...)` | admin-owned master data | `upsert` **would silently undo** an admin's rename or deactivation on every deploy |

Pick deliberately. Defaulting to `upsert` for admin-editable data is a data-loss bug on
a deploy cadence.

## State machine — data-driven, enforced by the database

Two tables (`status_definitions`, `status_transitions`) plus three SQL functions:

- **`can_transition(entity_type, from, to)`** — uses
  `from_status IS NOT DISTINCT FROM p_from`, which is what lets `NULL → new_order` be a
  legal *creation* rule.
- **`next_statuses(entity_type, from)`** — returns `to_status, label, allowed_roles,
  requires_reason`. The API drives the UI's action buttons from this, so legality is
  never hardcoded client-side.
- **`enforce_status_rules()`** — a *generic* trigger function taking the column name as
  `TG_ARGV[0]`, short-circuiting when the status is unchanged, else raising
  `check_violation`.

Wired per table via `CREATE TRIGGER ... enforce_status_rules('<column>')`, alongside a
history-writing trigger.

Consequences you must know:

- **Adding a status is two seeder rows, not an `if`.**
- Adding a state machine to a new table is **one `CREATE TRIGGER` line.**
- A migrated-but-**unseeded** database **rejects every order INSERT** — the transitions
  table is empty, so nothing is legal.

## Error handling — thrown-object convention

Factory at `helpers/common.ts:197-213`, **120 call sites**:

```ts
export const createError = (
  message: string,
  code?: string,
  statusCode?: number,
  data?: Record<string, any>
): Error => {
  const error = new Error(message) as any;
  if (code) error.code = code;
  if (statusCode) error.statusCode = statusCode;
  if (data) error.data = data;
  return error;
};
```

`data` is "structured detail returned in the response `data` block — a 429 that does not
say how long to wait tells the client nothing it can act on." It goes straight to the
caller, so **it must never carry anything sensitive.**

Caught by `controllers/_shared.ts` `fail()`, which reads `error.statusCode`. `message`
doubles as an i18n key, resolved at send time.

> **Field-name trap:** one repo throws `{ message, status: 404 }` — `status`, not
> `statusCode`. Its controllers read `statusCode`, so those errors surface as **400, not
> 404**. Use `createError` and the name `statusCode`.

## Data Mapper, not Active Record

Models are `sequelize.define` attribute declarations plus `associate`. **No instance
methods carrying business rules.** All behaviour lives in services.

`utils/db.ts:20` exports `M` — a typed view of `db` — precisely because `models/index.ts`
types `db` as `[key: string]: any`, so a typo like `db.RolePermision` was `undefined` at
runtime with no compile error. **Use `M.X` for direct model access**, `db.sequelize` for
transactions.

## Dependency injection — absent, deliberately

No container, no constructor injection; everything is a module-level import. The only
true injection points are the two factories below, and the strategy registries.

You test by swapping the env var that selects a strategy, not by passing a mock.

**Do not retrofit a DI container.** If you need a seam, add a strategy interface.

## Factory functions

**Middleware factories** — `requireUserType(...allowed)` pre-applied into
`requireMember` / `requirePartner` / `requireAdmin` / `requireMarketParticipant`, and
`checkPermissions(moduleKey, actions)`.

**Router factory** — `routes/notifications.ts:39-43` returns a **fresh**
`express.Router()`, mounted three times with a different gate and limiter each. The
comment states the rule:

> "A single shared router instance would carry whichever middleware was attached last."

That is the pattern for any resource several audiences share.

## Registry / convention-over-configuration

`models/index.ts:120` reads its own directory, requires each file, then makes a second
pass calling `associate(db)`. Same idea hand-written in `seeders/index.ts:64` (an ordered
`[name, fn][]` list) and in the route index.

---

## Anti-patterns present in this codebase

Know these so you do not spread them.

**God services.** Several repos have service files of 2,800–5,500 lines. The reference
repo fixed this by **foldering** — `services/member/`, `services/partner/`, `services/admin/`,
`services/otp/`, `services/notification/` — with a 948-line maximum. Follow the
foldering.

**`any` at every boundary.** Roughly 1,300 `: any` / `as any` per repo. It is structural,
not incidental: every repository signature is `(args: any)` and `models/index.ts` types
`db` as `[key: string]: any`, which is what forced `utils/db.ts` into existence. A lazy
`require` typed `any` is defensible; `(args: any)` on a repository is not.

**Dead, broken abstraction — `combinePermissionChecks`.** `middlewares/permission.ts:54`
has **zero call sites**, and its implementation is unsound: it promisifies
`checkPermissions`, but that middleware **responds directly** (`generalResponse(...403)`)
instead of calling `next(err)` — so on denial the inner promise neither resolves nor
rejects and **the request hangs after headers are sent.** Do not use it. Compose
middleware as an array in the route instead.

**Silent failure swallowing.** Intentional and documented in exactly two places
(`queueConfig.ts:42`, `events.ts:47`). Everywhere else it is a bug — the seeder helpers
record that older demo seeders logged-and-continued, so a failed seed still printed
"SEEDING COMPLETED" and exited 0.

**CommonJS/ESM straddle.** `queueConfig.ts:79` has `module.exports = {...}` alongside
`export const`, and `sendEmail.ts:7` uses `require("../utils/queueConfig")` specifically
to dodge an import cycle. It works, but it is an unresolved cycle wearing a disguise —
do not extend it.
