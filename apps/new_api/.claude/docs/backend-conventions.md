# Backend conventions

Express + TypeScript + Sequelize backends. **Read `variants.md` first** — it
says which of these rules hold everywhere and which are one repo only.

Code below is drawn from the **reference repo** — the most evolved of the set — unless
labelled otherwise.

**Identifiers have been renamed to a neutral domain** (`MemberProfile`, `requireMember`,
`partner_requests` …) so these documents carry no project naming. The *shape* is exact —
structure, ordering, options, comments — but names will not match what you find on disk.
Blocks marked *(abridged)* also have lines removed.

**Copy the shape from here; take the names from the sibling file you are working next to.**

## Orient before writing

1. **Open the repo** and confirm its stack from `package.json` and `src/`.
2. Check `variants.md` for this repo's queue system, RBAC presence, i18n and
   folder spellings.
3. Open a sibling file of whatever you are about to create and copy its shape. The
   repos have diverged enough that this beats any general rule here.

## The layer contract

```
routes/ -> validation middleware -> controllers/ -> services/ -> repositories/ -> models/
```

| Layer | May import | Should not |
| --- | --- | --- |
| `routes/` | middlewares, controllers, validation schemas | contain logic |
| `controllers/` | services, `generalResponse`, `_shared` | touch models directly |
| `services/` | repositories, other services, helpers | touch `req` or `res` |
| `repositories/` | `db` from `models` | contain business logic |
| `models/` | sequelize only | import a service |

These are **targets, not descriptions of the current code**. In the reference repo six
controllers import the model layer directly — `memberBenefitsController.ts`,
`adminEducationController.ts`, `memberCatalogController.ts`,
`adminApprovalController.ts` (all `import { db } from "@/models"`),
`userController.ts`, and `sessionController.ts` (imports a repository). Follow the
rule in new code; do not be surprised by the exceptions.

The two that matter most: **controllers should not reach past services to models**,
and **services must never touch `res`**. A service signals failure by throwing; the
controller's `catch` turns that into a response. Use the `createError` factory (see
**Errors** below) rather than building the object by hand.

## Response envelope — universal

`helpers/generalResponse.ts` — shape exact, names neutralised:

```ts
const generalResponse = (
  response: any,
  data: any = null,
  message = "",
  response_type: "success" | "error",
  statusCode = 200
) => {
  const language = response?.locals?.language ?? resolveLanguage(response?.req);
  const text = message && isTranslationKey(message) ? t(message, language) : message;

  response.status(statusCode).send({
    meta: { message: text, success: response_type === "success", status: statusCode },
    data: data,
  });
};
```

Envelope: `{ meta: { message, success, status }, data }`. Never `res.json`, never
`res.send` directly.
`meta.code` is required; see `api-limits-and-errors.md`.

The i18n lookup exists in only one repo. Elsewhere `message` is a literal
English string and there is no `t()`.

## Controllers

A controller — shape exact, names neutralised:

```ts
export const adminListMembers = async (req: Request, res: Response) => {
  try {
    const data = await members.listMembers(req.query as any, req.language);
    return generalResponse(res, data, "", "success", 200);
  } catch (error: any) {
    return fail(res, error);
  }
};
```

An empty `message` on success is normal.

`controllers/_shared.ts` — the service/controller contract:

```ts
export const fail = (res: Response, error: any, fallback = 400) =>
  generalResponse(
    res,
    error?.data ?? null,
    error?.message || "common.something_went_wrong",
    "error",
    error?.statusCode || fallback
  );
```

**There is no global error middleware and no `catchAsync`** — confirmed, zero hits
repo-wide. Every controller wraps its own body in `try/catch`. The only app-level
handler is the 404 at the bottom of `server.ts`.

Services throw via the `createError` factory in `helpers/common.ts` — **120 call sites**:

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

`message` doubles as an i18n key where the repo has i18n. `data` is structured detail
the client can act on — a 429's `retry_after`, a field list — and **it goes straight to
the caller, so it must never carry anything sensitive.**

> **Field-name trap:** one repo throws `{ message, status: 404 }` — `status`, not
> `statusCode`. Its controllers read `statusCode`, so those errors surface as **400, not
> 404**. Always use `createError`, and always the name `statusCode`.

One gap: `middlewares/auth.ts` calls `next(err)` on a passport error, which lands
on Express's built-in handler and returns **HTML, not the envelope**. The fix, one
4-argument error handler registered last, is in `api-limits-and-errors.md`.

> **Trap:** where a controller opens the transaction and passes it to the service (a
> per-controller `withTransaction` wrapper), every write the service made before it threw
> rolls back with it. A counter that must survive the failure goes outside the request
> transaction (`otp.md`, "Verify: find, reserve, compare, consume").

## Imports and path aliases

`tsconfig.json` defines `@/*` plus `@controllers/*`, `@helpers/*`, `@middlewares/*`,
`@models/*`, `@repositories/*`, `@services/*`, `@utils/*`.

Alias use is **layer-dependent**, not universal:

| Layer | Alias | Relative |
| --- | --- | --- |
| `routes/` | 164 | 8 |
| `controllers/` | 128 | 11 |
| `services/` | 42 | 124 |
| `repositories/` | 0 | 64 |
| `middlewares/` | 0 | 26 |
| `helpers/` | 2 | 12 |

Use aliases in routes and controllers; use relative imports in repositories,
middlewares and helpers. Match the file's neighbours.

## Routing

Audience lives in the URL (`/api/member/...`, `/api/partner/...`, `/api/admin/...`),
never in the body.

`routes/index.ts` global chain, in order:

```ts
router.use("/health", healthRoutes);   // FIRST - before the Redis-backed limiter
router.use(publicLimiter);
router.use(languageMiddleware);
router.use(deviceMiddleware);
```

`/health` is mounted ahead of `publicLimiter` deliberately: the limiter keeps
counters in Redis, so a health check behind it returns 500 when Redis is down
instead of reporting `redis: down`.

`deviceMiddleware` is the global parser behind `req.device`. The header set it should
read, the one platform enum, and the rule that client headers never authorise anything
are in `multi-client.md`, which names the parsed object `req.client` (as `force-update.md` does).

A module router — shape exact, names neutralised:

```ts
const router: Router = express.Router();

// requireAdmin proves the caller is staff; checkPermissions on each route proves
// they may perform that particular action.
router.use(authMiddleware, requireAdmin, adminLimiter);

router.get(
  "/",
  checkPermissions("members", ["view"]),
  validationMiddleware(AdminMemberListQuerySchema, "query"),
  adminListMembers
);
```

Router-level `.use()` carries auth + audience + rate limit; per-route middleware
carries permission + validation.

That holds only for a router mounted under its own prefix; never `router.use(limiter)`
inside a router mounted at `/` (`api-limits-and-errors.md`, "Mounting rate limiters").

**Known exceptions, all deliberate and documented in the code:**

- `routes/adminDashboard.ts` carries **no** `checkPermissions` — it summarises every
  module, so gating it on any one would 403 an admin off the screen sign-in lands on.
- `routes/adminAccount.ts` applies `authMiddleware, requireAdmin, adminLimiter`
  **per route** rather than via `router.use()`, and has no permission check — you do
  not need a permission to rename yourself.
- `routes/adminAuth.ts` cannot require an admin session; it issues one.
- `routes/adminApprovals.ts` (`GET /members`, `GET /partners`) and
  `routes/adminDashboard.ts` take query input with **no** `validationMiddleware`.

So "every admin route has both gates" and "every input is validated" are the
intent, not an invariant you can rely on when reading.

## Validation

`middlewares/validations.ts`, core:

```ts
const value = await schema.validateAsync(req[key], {
  abortEarly: false,
  stripUnknown: true,
});

Object.defineProperty(req, key, {
  value,
  writable: true,
  configurable: true,
  enumerable: true,
});
```

Used as `validationMiddleware(Schema, "body" | "query" | "params")`, default `"body"`.

**Why `defineProperty`:** on Express 5, `req.query` is an accessor that re-parses the
query string on every access. Verified against express 5.2.1:

```
req.query = {...}            does NOT throw, and has NO effect
Object.assign(req.query, x)  mutates a THROWAWAY object
req.query === req.query      false
```

Plain assignment silently discards every `.default()`, `.trim()` and coercion — a
paginated route receives `limit: undefined`. **Two of the repos are on Express 4**,
where plain assignment works; the `defineProperty` form is correct on both, so use it
everywhere.

Error path: field details go into `data.errors`, and the message is the schema's own
translation key if it supplied one, else `common.validation_failed`, at 400.

Schema rules that matter:

- Give `page` and `limit` `.default()` values — services read them unguarded.
- **Allow-list `sort` and `order`.** They reach an `ORDER BY`; free text there is an
  injection point no escaping fixes.
- Validate path params. Without it a malformed uuid reaches Postgres and returns
  `invalid input syntax for type uuid` — a database detail on the wire.
- Mirror database CHECK constraints as `.valid(...)`.

## Auth

Present in most of the repos, but **one has no RBAC at all** — see
`variants.md`.

`middlewares/auth.ts` uses `passport.authenticate("jwt", { session: false }, cb)` with
a custom callback that maps `info.code` to distinct messages rather than collapsing
everything to "session expired":

```ts
const [key, status] =
  code === AUTH_FAILURE.DEVICE_MISMATCH   ? ["auth.device_mismatch", 401]
  : code === AUTH_FAILURE.SESSION_REVOKED ? ["auth.session_revoked", 401]
  : code === AUTH_FAILURE.ACCOUNT_LOCKED  ? ["auth.invalid_credentials", 401]
  : code === AUTH_FAILURE.INVALID_TOKEN_TYPE ? ["auth.invalid_token", 401]
  : ["auth.session_expired", 401];
```

It then re-resolves the language (unknown when `languageMiddleware` ran) and rejects
non-`ACTIVE` accounts per status. Admins must additionally hold an active role.

Distinct messages tell a replayer which check failed. New code answers invalid, expired,
revoked and reused tokens with one 401 body and code, and keeps the reason for the audit row
(`sessions-and-tokens.md`; codes: `api-limits-and-errors.md`).

## RBAC

Two separate questions, kept apart deliberately:

- `users.user_type` (`member | partner | admin`) — which app the account is for.
- **RBAC** (`modules -> permissions -> roles`) — governs the **admin panel only**.

Audience gates, `middlewares/roles.ts` — names neutralised:

```ts
export const requireUserType = (...allowed: UserType[]) => {
  return (req: Request, res: Response, next: NextFunction) => {
    const user = req.user as RequestUserType | undefined;
    if (!user) return generalResponse(res, null, "common.unauthorized", "error", 401);
    if (!allowed.includes(user.user_type))
      return generalResponse(res, null, "common.forbidden", "error", 403);
    return next();
  };
};

export const requireMember = requireUserType(USER_TYPE.MEMBER);
export const requirePartner = requireUserType(USER_TYPE.PARTNER);
export const requireAdmin = requireUserType(USER_TYPE.ADMIN);
export const requireMarketParticipant = requireUserType(USER_TYPE.MEMBER, USER_TYPE.PARTNER);
```

These run **after** `authMiddleware`. Ownership is not checked here — that belongs in
the service, where the row is loaded.

Permission check, `middlewares/permission.ts` *(abridged — the real function wraps
this body in a try/catch returning 500 `common.something_went_wrong`)*:

```ts
export const checkPermissions = (moduleKey: string, requiredPermissions: string[]) => {
  return async (req: Request, res: Response, next: NextFunction) => {
    const user = req.user as RequestUserType;
    if (!user?.roles) return generalResponse(res, null, "common.unauthorized", "error", 401);

    const userRole = user.roles?.[0];
    const targetModule = userRole.modules.find((module: any) => module.key === moduleKey);
    if (!targetModule) return generalResponse(res, null, "common.forbidden", "error", 403);

    const missingPermissions = requiredPermissions.filter(
      (permission) =>
        !targetModule.permissions.some((p: any) => p.key === `${moduleKey}.${permission}`)
    );
    if (missingPermissions.length > 0)
      return generalResponse(res, null, "common.forbidden", "error", 403);

    next();
  };
};
```

**Permission key is `${moduleKey}.${action}`.** Note it reads `user.roles?.[0]` —
only the first role.

> **Do not use `combinePermissionChecks`.** It exists in `middlewares/permission.ts`
> but has **zero call sites**, and is unsound: it promisifies `checkPermissions`, but
> that middleware *responds directly* rather than calling `next(err)` — so on denial the
> inner promise neither resolves nor rejects and **the request hangs after headers are
> sent**. For an endpoint spanning modules, list the checks as separate middleware in the
> route.

Adding a permission means seeding three tables — `modules`, `permissions` (keyed
`<module>.<action>`), `roles_permissions` — then `npm run seed`. A `checkPermissions`
call with no matching row 403s every admin.

## Queues

**Check the repo first** — see `variants.md`. Some repos are BullMQ on Redis, some are
RabbitMQ, one adds AWS SQS, and one has no Redis at all.

### Producing — use the facade, not the raw queue

`utils/queueConfig.ts` is the producer facade. **Call `queue.addQueue(...)`**:

```ts
await queue.addQueue(queueListEnum.mailQueueList, {
  process: queueProcessList.SEND_MAIL,
  data,
});
```

`QueueService.addQueue` enqueues *and then* writes the `queue_logs` audit row:

```ts
async addQueue(queueName: string, params: QueuePayload): Promise<Job | null> {
  try {
    const job = await getQueue(queueName).add(params.process, params, {
      jobId: undefined,
    });
    await addSyncLog(params.process, params.data, String(job.id));
    return job;
  } catch (error) {
    console.error(`Failed to add to queue ${queueName}:`, error);
    return null;
  }
}
```

**Calling `getQueue(name).add(...)` yourself bypasses `addSyncLog` and the job never
appears in `queue_logs`** — the durable history. Always go through `queue.addQueue`.

> **Trap — two in the snippet above:**
>
> - **A bare `String(job.id)`.** BullMQ job ids are per-queue counters, so `mail` job 1 and
>   `push` job 1 are both `"1"`. If the worker's status update matches `queue_logs.queue_id`
>   on that bare id, one queue's completion rewrites another queue's row. Use a
>   queue-qualified id, `` `${queueName}:${job.id}` ``, in both `addQueue` and the worker.
> - **Enqueue, then INSERT.** A worker in the same process can finish a fast job before the
>   audit row exists. Its update matches nothing, and the row stays `INPROCESS` for good.
>   Write the row first and enqueue second, marking it FAILED if the enqueue throws, or
>   make the completion write an upsert. Both
>   calls also share one `try`, so a failed `addSyncLog` returns `null` for a job that *was*
>   enqueued. A logging failure must not report the job as lost.

A failure to enqueue is logged and swallowed: sending an email must not fail the HTTP
request that triggered it. The audit row is what makes the loss visible.

That holds only if `add` rejects: with the Workers' Redis options on the producer it hangs
while Redis is down instead (`bulk-processing.md`, "Redis for queues").

`utils/queueConfig.ts` is also where `shouldRunWorkers`, `startWorkers` and
`stopWorkers` come from, which `server.ts` requires.

### Queue definitions

`queues/index.ts`:

```ts
export const defaultJobOptions = {
  attempts: 3,
  backoff: { type: "exponential" as const, delay: 5000 },
  removeOnComplete: { age: 24 * 3600, count: 1000 },
  removeOnFail: { age: 7 * 24 * 3600 },
};
```

Names are plain with no environment prefix — BullMQ uses `:` as its key separator and
rejects names containing one. Environment separation is the `prefix` option
(`QUEUE_PREFIX`).

`attachQueueEvents()` subscribes to `failed` and `stalled` at queue level, separate
from the Worker, so a web instance running no workers still logs failures.

### Workers

`workers/index.ts`, *(abridged — this lives inside `startWorkers()` and is pushed onto
a module-level `workers` array)*:

```ts
const mail = new Worker<QueuePayload>(
  queueListEnum.mailQueueList,
  async (job: Job<QueuePayload>) => {
    await processQueueOperation(job.data, String(job.id));
  },
  {
    connection: redisConnection(),
    prefix: QUEUE_PREFIX,
    concurrency: MAIL_CONCURRENCY,
  }
);
```

Concurrency is **env-driven** — `Number(envs.QUEUE_MAIL_CONCURRENCY)`, defaulting to
`10` in `envConfig.ts`. Note the repo's own `.env` sets it to `1000`, which is the
failure mode the code comments warn about: a hundred-plus parallel SMTP sends trips
most providers' rate limits and the failures return as hard bounces.

Mark the audit row FAIL **only after the final attempt** — doing it on the first
misreports a job that succeeds on retry:

```ts
if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) { ... }
```

The gate has to cover every writer. A per-job-type handler that writes FAILED in its own
`catch` before rethrowing bypasses it. A later successful retry must also clear the error
column, or the row reads SUCCESS next to the first attempt's error.

### The audit trail

`APILogsStatus.FAIL` is the string `"FAILED"`, not `"FAIL"` — it must match
`enum_queue_logs_status` exactly. This was a real bug: the enum rejected `"FAIL"`, the
write was swallowed by a catch, and the log showed only successes.

`addSyncLog` stores `params.data` as given, so a secret in a job payload, such as an OTP in
a mail context, lands in `queue_logs` (`bulk-processing.md`, "Redis for queues"). What the
row may keep: `observability.md`, "Job payloads, queue audit rows and queue dashboards"; for
how long: `data-retention.md`.

### Bull Board

`/admin/queues`, outside `/api`, before the 404 handler. **Fails closed** — does not
mount unless `BULL_BOARD_USER` and `BULL_BOARD_PASSWORD` are set.

### Shutdown

Workers, then queues, then Redis, then the database. Closing connections first fails
every in-flight job and BullMQ counts those as failures rather than interrupted work.

That is the queue half; the full `SIGTERM` sequence and its deadline are in
`deployment.md`, "Graceful shutdown".

### RabbitMQ repos

The RabbitMQ repos keep the same producer facade shape (`queue.addQueue`) but differ
underneath, and **from each other**:

- One (`utils/rabbitConfig.ts`) reads and republishes an **`x-retry`** header,
  routing to `sqsQueueNames.dlq` past max retries. Its `deadLetterExchange` is `""` —
  the default exchange plus a routing key, not a named DLX.
- The other (`utils/rabbitMqConfig.ts`) uses **`x-retry-count`**.

`prefetch` replaces `concurrency`. Read the repo's own config before writing a producer.

Where a repo relies on a DLX past the last retry, nack or reject the message with
`requeue=false` (`channel.nack(msg, false, false)`). A plain `nack` requeues it, and an
ack never dead-letters, so the message is dropped (`bulk-processing.md`, "Choosing a
transport").

## Email

`helpers/sendEmail.ts`. Two entry points — **use `queueMail` from request paths**:

```ts
export const queueMail = async (
  email: string,
  subject: string,
  context: object,
  cc?: string,
  attachment?: any,
  templateName?: string
) => {
  const data = { email, subject, context, cc, attachment, templateName };
  await queue.addQueue(queueListEnum.mailQueueList, {
    process: queueProcessList.SEND_MAIL,
    data,
  });
};
```

`sendMail` has the identical signature and does the work. Load-bearing details:

- **Never pass a callback to `transporter.sendMail`.** nodemailer returns `undefined`
  rather than a promise when one is supplied, so the `async` function resolves before
  the SMTP attempt is made. This was a real bug: workers marked jobs COMPLETED,
  `queue_logs` recorded SUCCESS for undelivered mail, and retries could never fire.
- Check `info.rejected` explicitly — a connection can succeed while the server refuses
  the recipient.
- Guard the `from` header, or it renders `undefined <no-reply@...>` when
  `MAIL_FROM_NAME` is unset, which some providers reject.
- One pooled transporter per process (`pool: true`, `maxConnections: 5`).

> **Live bug — do not copy this:** in at least one backend at the time of writing,
> `sendMail` still passes a callback to `transporter.sendMail`, builds a new unpooled
> transporter for every send, and leaves `from` unguarded. SMTP failures are recorded as
> SUCCESS and never retried. No audited backend checks `info.rejected`. Look for an inline
> callback before trusting a repo's mail status:
>
> ```
> grep -rnE "sendMail\(.*(function|=>)" src/
> ```
>
> No match means no inline callback, not that the status is trustworthy; check
> `info.rejected` separately.

Templates are `.hbs` in `helpers/templates/`, registered as the Express view engine
with `defaultLayout: false`. `templateName` is the filename without extension;
omitting it falls back to `index.hbs`. The reference repo ships `index`, `otp-verification`,
`password-changed`, `password-reset`, `user-invite`.

## Notifications

The reference repo splits `services/notification/` into `notificationService.ts` (fan-out),
`pushService.ts` (FCM), `inboxService.ts` (the `notifications` table) and `events.ts`.
Notification copy lives in seeded `notification_templates` rows, not files.

The inbox router is mounted three times, one per audience, because `notifications` is
keyed on `user_id` alone:

```ts
router.use("/member/notifications", notificationRoutes(requireMember, memberLimiter));
router.use("/partner/notifications",  notificationRoutes(requirePartner,  partnerLimiter));
router.use("/admin/notifications",  notificationRoutes(requireAdmin,  adminLimiter));
```

That router-factory-taking-its-gate is the pattern for any resource all audiences share.

**Availability:** most repos have `firebase-admin` and socket.io. **One has neither** —
no push, no sockets, no `firebase-admin` dependency. Check `package.json` before adding
notification code, rather than assuming the infrastructure is there.

## Push notifications (FCM)

Push has **its own queue** (`pushQueueList` -> `"push"`) at higher concurrency than
mail: an FCM call is one HTTPS round-trip with no connection pool to exhaust.

### Message building — `utils/fcm.ts`

One builder for every push, so both platforms get the android + apns config:

```ts
export const buildFcmMessage = (args: {
  token: string;
  title: string;
  body: string;
  data?: Record<string, any>;
  provider?: string | null;
}): admin.messaging.Message => {
```

Three things it gets right that are easy to get wrong:

**Web gets a data-only message.** A message carrying a top-level `notification` block
is displayed by the Firebase service worker automatically, before any application code
runs. The app's own worker also listens on `onBackgroundMessage` and calls
`showNotification` — so every push produced **two popups for one event**. Dropping
`notification` when `provider === "web_push"` leaves exactly one displayer: ours, which
is the only one that can set the `tag` that collapses repeats, the click handler, and
the icon. Title and body then travel in `data`. **Android and iOS keep the top-level
block** — neither double-displays, and both need it.

**FCM data values must be strings.** Objects and arrays are JSON-encoded, scalars
stringified:

```ts
.map(([key, value]) => [
  key,
  typeof value === "object" ? JSON.stringify(value) : String(value ?? ""),
])
```

**Platform config is mandatory for heads-up delivery:**

```ts
android: {
  priority: "high",
  notification: {
    channelId: envs.FCM_ANDROID_CHANNEL_ID,
    sound: "default",
  },
},
apns: {
  headers: { "apns-priority": "10" },
  payload: { aps: { sound: "default" } },
},
```

`channelId` must match a channel the mobile app registers, or Android 8+ silently
drops the heads-up.

### Sending — `services/notification/pushService.ts`

Firebase is initialised **lazily, once**:

```ts
const app = () => {
  if (initialised) return true;
  if (!isFirebaseConfigured()) return false;
  if (!admin.apps.length) {
    admin.initializeApp({ credential: admin.credential.cert(firebaseConfig as any) });
  }
  initialised = true;
  return true;
};
```

At module load it would run on every process that merely imports from this file —
including migrations and seeders, which have no business holding Firebase credentials.
Note the guard is `isFirebaseConfigured()`, not a truthiness check on `firebaseConfig`,
which is a constant and always truthy.

Device selection:

```ts
export const pushableDevices = (user_id: number | bigint) =>
  findAllUserDevice({
    where: {
      user_id,
      is_active: true,
      blocked_at: null,
      push_token: { [Op.ne]: null },
    },
    attributes: ["id", "device_uuid", "device_name", "push_token",
                 "push_provider", "platform", "language_code"],
  });
```

There is a partial index built for exactly this lookup:
`idx_devices_push ON user_devices (user_id) WHERE push_token IS NOT NULL AND is_active`.

Neither the predicate nor the index has a session or account-status term. A device whose
session was revoked or has lapsed stays pushable until something clears `push_token` or
`is_active`. The session-gated predicate is in `push-and-sessions.md`.

**Every attempt writes a `notification_deliveries` row**, including when FCM is not
configured — recording the intent rather than silently swallowing the push. That table
is the only thing that can answer "did this member actually receive it?" once the job
has aged out of Redis.

**Errors are never thrown.** One dead handset must not fail a job that delivered to
three others; `sendPushToDevices` returns how many devices it reached.

### Token capture — the trap

`middlewares/pushToken.ts` exists because its absence was a **silent, complete failure
of push**. `deviceService.upsertDevice` writes the token but only runs at sign-in, so:

1. user signs in — notification permission not granted yet, device row gets no token
2. user grants permission, browser obtains a token
3. every later request carries `X-Device-Token`
4. **nothing wrote it** — `push_token` stayed NULL for ever, `pushableDevices` returned
   nothing, no push was ever attempted

From outside that is indistinguishable from a broken Firebase setup. `claimPushTokenFor(req)`
is called **from `authMiddleware`**, not mounted separately, because it needs both
`req.device` (global) and `req.user` (per-route). It is fire-and-forget, does nothing
unless the header is present, and its UPDATE carries `IS DISTINCT FROM` so an unchanged
token writes nothing.

It also **unclaims the token from any other device row first**. An FCM token identifies
a *browser*, not an account: when someone signs out and a colleague signs in on the same
machine, Firebase hands out the same token, and if the old row kept it the wrong person
gets notified.

The unclaim is not specific to this middleware. Every audience's login device upsert and
`/devices` registration endpoint must unclaim the token the same way. Where the token
column is UNIQUE, skipping it makes the sign-in fail instead of moving the token. What
else a re-registration resets is in `push-and-sessions.md`.

### Per repo

One repo has **two device tables** — `Device` and `PartnerDevice` — and branches on
audience. The reference repo deliberately collapsed that into a single `user_devices`
keyed by `user_id`, where audience selects the *template*, not the device table. A third
has `devices` plus `users_tokens` and a `firebaseConfig.ts` with no `fcm.ts` builder.
**Check `src/models/` before querying.**

## Realtime (socket.io)

Present in most of the repos. **Absent in one** — check for `socket.io` in
`package.json` first.

Initialised in `server.ts` after the HTTP server is created:

```ts
const io = new Server(http, {
  cors: { origin: "*", methods: ["GET", "POST"], credentials: true },
  pingTimeout: 60000,
  pingInterval: 25000,
});
initializeSocketIO(io);
```

### Handshake auth

`io.use(...)` runs before any connection is accepted. The reference repo reads the token from
`handshake.auth.token`, falling back to `handshake.query.token`, stripping `Bearer `:

```ts
io.use(async (socket: SocketAttribute, next: NextFunction) => {
  let queryToken = socket.handshake.auth?.token?.toString()?.replace("Bearer ", "");
  if (!queryToken) {
    queryToken = socket.handshake.query?.token?.toString()?.replace("Bearer ", "");
  }
  if (!queryToken) return next(new Error("Authentication token required"));
  await authenticateSocketUser(socket, queryToken, next);
});
```

`authenticationSocket.ts` verifies the JWT, loads the user, and hangs it on
`socket.decoded` (typed by `SocketAttribute extends Socket`).

Do not copy the `handshake.query.token` fallback. It puts the token in the URL, where
access logs record it. New code reads `handshake.auth` (or the `Authorization` header, as
`realtime.md` shows) and never the query string (`sessions-and-tokens.md`, "Never a token
in a URL").

> **Known bug — do not copy this check.** `socketIO/authenticationSocket.ts` rejects on
> `user.is_active === false`. **`users.is_active` does not exist**; the column is
> `status`, and `middlewares/auth.ts` says outright that "`status` replaced the
> is_active / is_suspended booleans". So the expression is always
> `undefined === false` and the guard never fires — a suspended or deactivated account
> can still open a socket. New socket auth should check
> `user.status !== USER_STATUS.ACTIVE`, matching the HTTP path.

### Rooms

The reference repo joins a personal room on connect and exposes generic join/leave:

```ts
socket.join(`user-${userId}`);

socket.on("join-room", (data: { roomId: string }) => { ... });
socket.on("leave-room", (data: { roomId: string }) => { ... });
```

Room-event replies carry `response_type: "success" | "error"`, echoing the HTTP
envelope's vocabulary.

Note the join handler does **no authorisation** — any authenticated socket may join any
`roomId` it names. Only the personal room is server-assigned. If you add a room that
carries private data, check membership before joining.

### Emitting from services

One approach assigns `global.io` in `initializeSocketIO` and declares it globally:

```ts
declare global { var io: Server; }
```

`server.ts` also exports `io`. Another repo does this more carefully — a tiny holder
module so nothing has to import the bootstrap and risk an import cycle:

```ts
let io: Server | null = null;
export const setIo = (server: Server) => { io = server; };
export const getIo = (): Server | null => io;

export const personalRoom = (scope: string, id: string): string =>
  `${scope === "partner" ? "partner" : "user"}:${id}`;

export const conversationRoom = (conversationId: string): string =>
  `conversation:${conversationId}`;
```

`getIo()` returns `null` until `initSocket()` runs, so REST-only and test contexts
degrade instead of crashing. **Prefer this holder pattern over `global.io` in new work**
— and always null-check before emitting.

### Presence

`sockets/presence.ts` tracks which principals have at least one live socket, in memory,
per instance. `addSocket` returns true only on the **first** socket (offline -> online)
and `removeSocket` only on the **last** (online -> offline), so presence is announced on
real transitions rather than on every extra tab:

```ts
const cameOnline = addSocket(key, socket.id);
socket.join(personalRoom(scope, id));
registerChatGateway(io, socket);
if (cameOnline) void broadcastPresence(scope, id);

socket.on("disconnect", () => {
  const wentOffline = removeSocket(key, socket.id);
  if (wentOffline) void broadcastPresence(scope, id);
});
```

Presence decides **real-time delivery vs offline push** — if a principal has a live
socket, emit; otherwise send an FCM push. That is the integration point between the two
halves of this document.

### Two constraints to respect

**In-memory presence is single-instance.** Scaling horizontally needs the socket.io
Redis adapter plus a shared presence store, or a second instance sees everyone as
offline and pushes to users who are looking at the screen.

**Sockets need the always-on Node process.** Where a repo also has a serverless-http /
Lambda deploy path, its socket bootstrap does **not** run there — no persistent
connections. Check which deploy target you are changing before relying on realtime.

## Crons

`node-cron`, registered at import. Note that in one repo `crons/index.ts` is an **empty
stub** with no scheduled jobs at all — check before assuming crons run.

A real registry:

```ts
const runCrons = () => {
  try {
    scheduleAiTimeoutSweep();
    scheduleClassificationSweep();
    scheduleQueueLogCleanup();
    scheduleBulkJobCleanup();
    scheduleOtpCleanup();

    console.log("✅ All cron jobs initialized successfully");
  } catch (error) {
    console.log("Something went wrong with crons ", error);
  }
};

runCrons();
```

`runCrons()` self-invokes; `server.ts` triggers it with a bare
`require("./crons/index")`. One file per job, each exporting a single `scheduleX()`
owning its schedule, env var and doc comment.

**No distributed lock.** Registration happens on every process that loads the server,
so two instances run every job twice. The deployment relies on
`instances: 1, exec_mode: 'fork'` in `ecosystem.config.js`. Read that file's note
before scaling out; if you do, a job that must not double-run needs its own guard, or
move it to a BullMQ repeatable job where Redis arbitrates.

A per-process `isRunning` flag is not that guard; row claims and the leader lock are in
`bulk-processing.md`, "Cron claims and the leader lock".

Because registration happens at import, turning workers off (`shouldRunWorkers`) does not
turn crons off: every web instance still runs them (`bulk-processing.md`, "Worker-only
deployments and pool maths"). Pass a `timezone` to every `cron.schedule` rather than
following the host clock (`api-limits-and-errors.md`, "Time zones and dates"). What
`scheduleOtpCleanup` and `scheduleQueueLogCleanup` should delete, and when, is in
`data-retention.md`.

## Rate limiting and proxies

Per-audience limiters in `middlewares/rateLimit.ts` — spelled `rateLimiter.ts` in one
repo, and absent entirely in another. Typical set: `publicLimiter`, `memberLimiter`,
`partnerLimiter`, `adminLimiter`.

```ts
app.set("trust proxy", Number(envs.TRUSTED_PROXY_HOPS));
```

A hop **count**, not `true`: trusting every proxy means trusting a client-supplied
`X-Forwarded-For`, which lets a caller fake a fresh rate-limit bucket per request.

## CORS

The `Access-Control-Allow-Headers` list is a **hand-rolled middleware that runs before
`cors()`**, not part of the `cors()` call:

```ts
app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", req.headers.origin || "*");
  res.header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS, PATCH");
  res.header("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Language, ...");
  res.header("Access-Control-Allow-Credentials", "true");
  next();
});

app.use(cors({ origin: "*" }));
```

**In this chain that list has no effect:** `cors({ origin: "*" })` runs second, overwrites
Allow-Origin with `*` and, with no `allowedHeaders`, reflects whatever a preflight asks
for, so every header passes. Do not "fix" it by deleting the `cors()` line (`security.md`,
"Transport, headers, CORS").

Use one mechanism: an explicit origin allow-list and an explicit `allowedHeaders` array.
Once that is in place a browser preflight does reject any header the server does not
name, so `X-Language` must be in it, or the client silently falls back to
`Accept-Language`. The header set and where to allow-list it are in `multi-client.md`.

## Swagger

OpenAPI 3.0.3 via `swagger-jsdoc`, sourced from **standalone `.yaml` files**, not
JSDoc above routes:

```ts
apis: [path.resolve(__dirname + "/../swagger/*.yaml")],
```

The glob is flat, one level — a yaml in a subfolder is not picked up. The server URL
already includes `/api`, so paths in the yaml are written **without** it.

Folder is `swagger/` in some repos and **`swaggers/`** in others — check before creating
one. One yaml per module. Some repos put basic auth in front of the docs route.

Keep the allowed values for `sort`, `order` and status filters in step with the Joi
schema — the same allow-list written twice, and it drifts.

## Adding an endpoint

1. Joi schema in `helpers/validationSchema[s]/<module>.ts`.
2. Repository function, only if you need a query shape that does not exist.
3. Service function — business rules, ownership check, transaction.
4. Controller method — thin, `try/catch`, `fail(res, error)`.
5. Route wiring, then mount in `routes/index.ts`.
6. Swagger path in the module yaml.
7. Permission + seeder rows if you added a `checkPermissions` module or action.

## Adding a module

Migration -> model -> repository -> Joi schema -> service -> controller -> route ->
mount -> swagger -> permission and seeder rows. For the first three see
`database-conventions.md`.
