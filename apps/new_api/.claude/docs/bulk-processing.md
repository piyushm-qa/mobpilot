# Bulk processing

Heavy and high-volume work without blocking the event loop or overloading the database, the
queue or a provider: bulk email and push, campaign and chunked jobs, outbound idempotency,
provider limits, deliverability, SQS and Lambda consumers, DLQs, bulk endpoints, exports,
backfills, whole-table jobs, cron claims, worker-only deployments and CPU-heavy work. It
builds on `backend-conventions.md` (queue facade, `defaultJobOptions`, the concurrency
warning, `queueMail`, RabbitMQ retry headers) and `databases.md` (Redis scope) without
restating them. Alarm plumbing is in `observability.md`, retention windows are in
`data-retention.md`, and inbound `Idempotency-Key`, pagination and timeouts are in
`api-limits-and-errors.md`. Push-token lifecycle is in `push-and-sessions.md`, general
kill switches are in `maintenance-mode.md`, and shutdown, the backfill interlock and job
registries are in `deployment.md`.

---

## What happens at 1,000 and at 100,000

Three shapes appear in the audited backends, a fourth projects the inline-send backend to a bulk send, and the last is the design below (figures are projections from code, not measured):

| Shape | 1,000 recipients | 100,000 recipients | Breaks first |
| --- | --- | --- | --- |
| **Inline send in each request**, a new SMTP connection per mail | 1,000 requests, each held for its own SMTP round-trip | Not possible without a queue | Provider connection and rate limits, which surface as 500s on an action that **already committed** |
| **One job per recipient, enqueued in a request loop** | 1,000 sequential enqueues (a Redis add and an audit INSERT each) inside the transaction, then ~1,000 unbounded SMTP connections | ~100k payloads in Redis and ~100k audit rows. File descriptors and ephemeral ports risk running out, and RSS nears the memory restart | DB pool, Redis memory, provider rate |
| **Serial consumer, a new transporter per message** | Minutes to tens of minutes, one TLS handshake at a time | About a day | Throughput. It is safe, but useless for bulk |
| **One Lambda invocation per message** | Competes with the API for account concurrency | The whole account is throttled | API calls return gateway 500s while `Errors` stays flat |
| **Campaign job plus chunked children** (below) | 1 job row + 1,000 recipient rows, 1 parent, 2 chunks | 1 job row + 100,000 recipient rows, 200 paced chunks | The provider's 24-hour quota and send rate, which set how long the run takes |

The pressure points are the event loop, SMTP connections, the provider's send rate, Redis
memory and the DB pool. Keep payloads to ids, and compile templates once per process; one
backend compiles a Handlebars template synchronously on every mail job.

## The bulk-send design

**The request only records intent.** It validates, writes one `bulk_jobs` row, enqueues one
parent campaign job **after commit**, and returns `202` with the job id. It never loops over
sends or enqueues. It never starts a fan-out that it does not await. A `GET` on that job
returns its status and counters (`total`, `processed`, `sent`, `failed`, `suppressed`), so the
client can show progress.

> **Live bug — do not copy this:** in one backend at the time of writing, controllers start a
> per-recipient notification loop after responding, un-awaited and untracked. A restart
> mid-loop silently drops the remaining recipients, and nothing records who was missed.

**The parent pages recipients by keyset, in chunks of about 500.** Per page it does three
things. It inserts `bulk_job_recipients` rows (`ON CONFLICT DO NOTHING`). It enqueues the
children in one call: BullMQ `addBulk`, or SQS `SendMessageBatch` at 10 entries per call. It
stores its cursor on the job row, so a restarted parent resumes instead of starting over.

**Every child gets a deterministic id**, such as `${bulkJobId}-${recipientId}` or
`${bulkJobId}-${chunkNo}`. BullMQ ignores an id it still holds, but `removeOnComplete` ages
jobs out, so the durable guard is the recipient row. Keep `:` out of custom ids, for the same
reason queue names avoid it. **Never key a durable record on BullMQ's auto-generated
`job.id`.** It is a per-queue counter. `backend-conventions.md`'s queue-qualified
`${queueName}:${job.id}` stops cross-queue collisions, but the counter still restarts at 1
after a Redis flush (`databases.md`), so a send ledger or recipient row keys on your own id.

**`(bulk_job_id, recipient)` is the idempotency key.** The parent pre-inserted the row as
`PENDING`, so the chunk worker claims it with an `UPDATE`, not an insert:

```sql
UPDATE bulk_job_recipients SET status = 'SENDING', claimed_at = now()
WHERE bulk_job_id = :j AND recipient = :r
  AND (status IN ('PENDING','FAILED') OR (status = 'SENDING' AND claimed_at < :cutoff))
RETURNING recipient;
```

No row back means the recipient is taken or done. The worker then records `SENT`, or
`SUPPRESSED`, and bumps the counters. On the final failure it sets `status = 'FAILED', error = …`
and never deletes the row. A retried chunk skips rows already `SENT`. Give each recipient its own try/catch,
so one bad address never aborts 100,000. Keep a `processed` counter even when it looks
redundant. One backend records `fetched` because `created` sits near zero in steady state,
and a count of creations alone would hide a run that did nothing.

```sql
-- illustrative shape, not copied from a repo
CREATE TABLE bulk_jobs (
  id uuid PRIMARY KEY, kind text NOT NULL, category text NOT NULL,  -- transactional | marketing
  status text NOT NULL, cursor text,          -- QUEUED | RUNNING | COMPLETED | FAILED | CANCELLED
  total int, processed int, sent int, failed int, suppressed int,   -- counters, default 0
  created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE bulk_job_recipients (
  bulk_job_id uuid NOT NULL REFERENCES bulk_jobs(id), recipient text NOT NULL,
  status text NOT NULL DEFAULT 'PENDING',     -- PENDING | SENDING | SENT | FAILED | SUPPRESSED
  claimed_at timestamptz, error text, PRIMARY KEY (bulk_job_id, recipient));
```

`bulk_job_recipients` holds addresses, and its purge window belongs in `data-retention.md`.

## Concurrency is not a rate limit

**Pace the provider with a rate knob, not with `concurrency`.** `concurrency` caps jobs in
flight, not starts per second, and caps nothing if the handler returns before its I/O ends.
The rate knob is the BullMQ Worker's `limiter: { max, duration }`, sized to the provider
rate. Lambda has no rate knob. An SQS event source's `maximumConcurrency` (minimum 2) caps
concurrent invocations, so throughput is roughly `maximumConcurrency` ÷ average send time.
Size it from that, and pace inside the handler when the provider rate is lower. With RabbitMQ
or an SQS poller, pace inside the consumer.

> **Live bug — do not copy this:** in one backend at the time of writing, mail jobs resolve
> before SMTP finishes (the callback bug in `backend-conventions.md`, 'Email'), so a
> concurrency of 10 limits nothing and no queue sets a `limiter`. One template backend's mail
> consumer runs at `prefetch` 100 with a transporter per message: up to 100 SMTP connections.

## Provider limits: write them down per project

**Record these before the first bulk send.** None of them can be read from code.

| Record | Why |
| --- | --- |
| SES sandbox or production | A sandboxed identity is not fit for bulk sending |
| The 24-hour quota and the maximum send rate | The rate is the limiter value. The quota is the largest campaign one day can carry. SES counts recipients, not messages, so size the limiter in recipients per second |
| The AWS account that **owns** the SMTP credentials | In one serverless backend this is a different account, and quota, sandbox status and DKIM can only be checked there |
| Transporter | Pooled, with a bounded `maxConnections`. A transporter with no pool pays one TLS handshake per mail |
| nodemailer timeouts | Connection, greeting and socket timeouts whose sum, times the in-handler attempts, stays below the function timeout and the visibility timeout |

> **The failure this prevents:** nodemailer's default `connectionTimeout` (120 s) is longer
> than a 60 s email Lambda. An unreachable SMTP endpoint gets the invocation killed
> mid-connect: no catch runs, nothing is logged, and the email is lost. One serverless backend
> sets 10/10/20 s, which turns this into a real error and a redrive.

## Outbound side-effect idempotency

Every transport here delivers **at least once**: SQS, BullMQ retries and stalled re-runs,
and RabbitMQ after a restart. An email, SMS or push cannot be undone, so it needs a ledger
that turns a second delivery into a no-op.

**Claim, send, mark. Release only on the final failure.**

1. Mint the key at publish time: a UUID in the message, or `(bulk_job_id, recipient)`.
2. For a single message keyed by a UUID minted at publish time, claim with
   `INSERT … 'SENDING' … ON CONFLICT DO NOTHING RETURNING`; no row means taken. A bulk
   recipient is claimed with the `UPDATE` in 'The bulk-send design'.
3. Send, then mark the row `SENT`.
4. For a single message, on the **final** failure, delete your own `SENDING` row and throw, so
   a replay can send. A bulk recipient row is marked `FAILED` instead, never deleted.

| The claim failed and the row is | Do |
| --- | --- |
| `SENT` | A true duplicate: ack or delete it |
| `SENDING`, younger than the worst-case send time | **Do not ack.** Throw or extend visibility, so the message returns later |
| `SENDING`, older than the worst-case send time, retries included | The holder died. Take over (`UPDATE … WHERE claimed_at < :cutoff RETURNING`) and send; the holder may have sent before dying, so a takeover can duplicate. That is acceptable for mail, not for a charge |

> **Live bug — do not copy this:** in one backend at the time of writing, the ledger has only
> steps 1–4. A crash between claim and mark leaves a `SENDING` row; every redelivery returns
> normally and the poller deletes it: no send, no DLQ entry, no reaper. A second consumer
> (rolling-update overlap, a laptop on a shared queue) deletes a duplicate of a send that may fail.

**Never rethrow a bookkeeping failure after the side effect succeeded.** One backend sends,
then rethrows when its audit write fails, so a DB blip re-sends the SMS or push and pays for
it again. Write `SENT` to
the ledger first, and treat the audit row as best-effort. **Never claim and then start a send
you do not await**, because an interrupted send never releases its claim. Prune `SENT` rows
after the redelivery window, which `data-retention.md` sets.

## Enqueue only after commit

**Enqueue jobs and write fan-out notification rows only after the transaction commits** (the
Observer invariant in `design-patterns.md`). One backend breaks it three ways at the time of
writing: emails queued inside a transaction that can still roll back; a notification
`bulkCreate` run outside the transaction, whose rows survive a rollback; and a job enqueued
before commit that can run first, find no row, and be logged SUCCESS.

```ts
// illustrative shape
const change = await sequelize.transaction((t) => applyChange(input, { transaction: t }));
// reached only after COMMIT resolved; never throws into the request
await startBulkNotify(change.id).catch((err) =>
  logger.error({ err }, "bulk enqueue failed; backstop re-enqueues"));
```

Sequelize 6 runs `afterCommit` hooks in a `finally`, even when COMMIT fails, and awaits them.
Enqueue after `sequelize.transaction()` resolves, and let the backstop cron ('Whole-table
scheduled jobs') re-enqueue a `QUEUED` `bulk_jobs` row that has no parent job.

## Deliverability

No audited backend handles bounces or complaints, sends `List-Unsubscribe`, or has an
unsubscribe link. Before the first bulk or marketing send:

- **Keep a suppression table**, fed by an SES configuration set → SNS → SQS → a consumer.
  **Check it before enqueue**; a suppressed recipient is recorded `SUPPRESSED` at no cost.
- **Flag every template `transactional` or `marketing`.** Suppression applies to both;
  per-category preferences only to marketing, so an opt-out never blocks a login code.
- **Give non-transactional mail one-click `List-Unsubscribe` plus
  `List-Unsubscribe-Post: List-Unsubscribe=One-Click`, both DKIM-signed (RFC 8058), and a
  visible link.**
- **Non-production mail goes to an allow-list or a redirect-all** (`deployment.md`).

## Choosing a transport

**Use the transport the repo already runs.** Detect it per `variants.md`, 'Queue system'.
For a new service:

| | BullMQ + Redis | RabbitMQ | SQS poller | SQS → Lambda |
| --- | --- | --- | --- | --- |
| Needs | always-on Node and Redis | a broker | AWS only | a serverless deploy |
| Bulk enqueue | `addBulk` | a publish loop | `SendMessageBatch` | `SendMessageBatch` |
| Dedupe | custom `jobId`, while the job exists | ledger | ledger | ledger |
| Dead letters | the failed set, until `removeOnFail` | DLX, **only on nack or reject with `requeue=false`** | `RedrivePolicy` | `RedrivePolicy` |
| Payload lives in | Redis RAM | the broker | SQS, 1 MiB max (256 KiB before Aug 2025; check the current quota) | SQS, 1 MiB max (256 KiB before Aug 2025; check the current quota) |

> **Live bug — do not copy this:** in one template backend at the time of writing, the
> RabbitMQ consumer **acks** after the last retry, expecting the DLX to take the message. An
> ack never dead-letters, so poison messages vanish; retries also republish with no delay.

## SQS consumers

- **Delete a message only after its handler resolves**, and set the visibility timeout above
  the handler's worst case, retries and SMTP timeouts included. One backend's own migration
  notes that a send can run about 90 s, longer than its queue's visibility timeout.
- **`MaxNumberOfMessages` is a batch size, not a concurrency cap.** Use a semaphore, request
  `min(10, freeSlots)`, and long-poll with `WaitTimeSeconds: 20`.
- **Define a `RedrivePolicy` for every queue in infrastructure code.** One backend's mail DLQ
  exists only outside the code, and nothing reads it.
- **Keep payloads small: ids and S3 keys, not content.** Attachments travel as S3 keys. Credentials are resolved at
  send time, never put in the message, so a rotated password also covers mail already queued.
- **Log a failed startup reachability check instead of crashing,** and never point a local
  backend at a shared queue. That second consumer is what makes the ledger above lose mail.
- **Shut down in `deployment.md`'s order ('Graceful shutdown'): stop receiving, let the 20 s
  long poll return, drain handlers, then close the DB.** A handler longer than the drain
  deadline relies on the ledger's stale-claim takeover above.

## Lambda event sources

- **Set `functionResponseType: ReportBatchItemFailures`** whenever the handler returns
  `batchItemFailures`; without it the list is ignored and the failed message is deleted.
- **Keep `VisibilityTimeout` ≥ 6× the function timeout**, and above the worst-case handler.
- **Nothing is fire-and-forget in a Lambda**, in a request or a scheduled handler.
- **Batch size is not concurrency.** Cap the event source with `maximumConcurrency`.
- **Before a bulk run, check `aws lambda get-account-settings`.** One serverless backend's
  account allows 10 concurrent executions, shared by every function in dev and prod.
  Reserved concurrency cannot be set until unreserved concurrency exceeds 100, so the
  event-source cap is the only lever. Throttled API calls return
  `{"message":"Internal server error"}` with `Errors` flat, so alarm on `Throttles`.
- **Give every function that enqueues its own queue URL, and log loudly when it is missing.**
  One worker lacked it; its retries returned null while its logs said "retry enqueued".

> **Live bug — do not copy this:** in one serverless backend at the time of writing, billing
> emails from the payment webhook are `void` promises. The invocation freezes once the handler
> resolves (for an async handler `callbackWaitsForEmptyEventLoop` does not change that), and
> production has lost them. Its sweeps claim a per-user flag, then send un-awaited, so an interrupted send is lost.

| ✅ Do | ⛔ Don't |
| --- | --- |
| Set `ReportBatchItemFailures` on every `sqs` event that returns `batchItemFailures` | Return `batchItemFailures` without it |
| Pair `VisibilityTimeout` 5400 with a 900 s worker (6×) | Pair 960 with a 900 s worker (≈1.07×), as one backend does under a comment claiming 6× |
| Set `maximumConcurrency` on the event source | Leave it uncapped against a shared account pool |
| `await` the send, or enqueue it | `void sendEmail(...)`, or a `.then()` nothing awaits |

**Gate:** recommended check. A CI script parses `serverless.yml` and fails when an `sqs`
event lacks `functionResponseType` or `maximumConcurrency`, or when a queue's
`VisibilityTimeout` is under 6× its consumer's `timeout`.

## DLQ policy

**Every DLQ gets a consumer or an alarm.** In two backends the email DLQ has neither, so
dead letters sit unseen until retention deletes them (14 days in one). Two consumers are worth
copying. One **finalises state**: it marks the task failed, releases held quota, and swallows
its own errors so it never loops. The other **persists every dead letter**, upserting by
message id with `alerted` and `replayed` flags, and pages with a 5-minute dedup.

**Notify the user once, from the final failure.** One backend notifies per failed receive, so a
`maxReceiveCount` of N sends N "not delivered" alerts. Replays go back through the ledger.

**Alarm** on DLQ depth, oldest-message age, a stalled scheduler and throttles, as
`observability.md` ('Alerting and dead-man switches') sets out.

## Bounded bulk endpoints

**Cap the ids per call, and report an outcome for each id.** One backend caps at 500 and
another at 50. Above the cap, return 400 and name the ops path for backlogs. Authorise once
per distinct parent, select only the columns you need, and use one transaction with a single
`bulkCreate` of audit rows. Return `results: [{ id, outcome }]` plus a summary carrying
`partial: true`, so a partial refusal never reads as success. Skip ids that already exist, so
a retry never gets a 409.

**Give a batch or import route its own body parser, limited to the id cap × the largest
item** (the default limit and 413 mapping are in `api-limits-and-errors.md`).

## Exports

**Count first, and never apply a silent limit.** Run `COUNT` without includes; above the cap
return 400 with an actionable message; otherwise find with an explicit column list and
`limit: cap` as a second guard. A bare `.limit(cap)` gives a truncated file that looks complete.

**The cap also bounds CSV and XLSX serialisation**, which is synchronous event-loop work. If
it is raised materially, stream, and handle a mid-stream DB error explicitly: after the
headers go out it yields a valid-looking truncated file. Guard cells against formula injection.

> **Live bug — do not copy this:** in one backend at the time of writing, admin CSV exports
> apply a 10,000-row `.limit` with no count, no 400 and no marker. They build the whole string
> in memory, under a comment that says "streams".

## Ops backfills, silence and coalescing

**A backfill is safe to point at production by default.** It is a dry run unless called
with `apply: true`, is bounded by `limit` (default 500), and returns `remaining`. It is
idempotent, skips existing outputs, never modifies originals, and collects per-item failures.
It is a `POST` behind the ops-command guard, which fails closed with 503 when its token is
unset for the environment. It runs under a transaction-scoped advisory lock built like the one
in 'Cron claims and the leader lock', with its own key namespace. The environment interlock
and the rollback table are in `deployment.md`.

**Imports and backfills send no per-row notifications.** Give the path a per-operation
`silent` option. One backend used its global email switch to stop a backfill spamming users;
lifting the switch then re-armed every queued email type at once. The switch itself, its
exemptions and its suppressed result are in `maintenance-mode.md`, 'Kill switches'.

**When one change creates many rows, coalesce.** Write N in-app records with one `bulkCreate`
and no push, then one summary push per recipient ("12 new tasks"). One backend already sends
the single summary push to avoid twenty alerts in a second, though it still inserts the
records one by one. No audited backend has a CSV import; a new one uses the bulk shape.

## Whole-table scheduled jobs

- **Page by keyset** (`WHERE id > :lastId ORDER BY id LIMIT :n`). One backend loads about
  46,000 records before looping. Another loads every free-plan user inside a 300 s Lambda.
- **Keep a time budget** (`context.getRemainingTimeInMillis()`), checkpoint, stop cleanly.
- **Make every item idempotent.** A Lambda async retry of a scheduled run starts from the top.
- **Record progress** in a RUNNING → COMPLETED/FAILED row with counts; try/catch per item.
- **Throughput must beat arrivals.** One cron takes 50 rows an hour (its comment says every 5
  minutes), which caps it at 1,200 a day.
- **Keep a backstop:** a durable job row (status, attempts, max attempts, start time), a queue
  nudge after commit, and a cron that re-runs pending, failed and stale rows inline under a row
  lock, so the work finishes even when Redis is down.

## Cron claims and the leader lock

**A cron that sends claims its rows first.** A per-process `isRunning` flag only stops a tick
from overlapping itself, and one backend has five crons with no guard at all.

```sql
-- illustrative shape
UPDATE reminders SET status = 'SENDING', claimed_at = now()
WHERE id IN (SELECT id FROM reminders WHERE status = 'PENDING' AND due_at <= now()
             ORDER BY due_at LIMIT 100 FOR UPDATE SKIP LOCKED)
RETURNING id, user_id;
```

For one row, `UPDATE … SET attempt = attempt + 1 WHERE status IN ('PENDING','FAILED')
RETURNING` does the same. Computing the attempt in SQL stops a lost update from defeating the
retry cap. In Mongo, use `findOneAndUpdate` on `{ flag: null }`.

> **Live bug — do not copy this:** in one backend at the time of writing, a cron selects 50
> pending rows with no order, lock or claim. It pushes, and only then updates their status.
> Two instances push twice.

**`pg_try_advisory_xact_lock` gives a job to one replica, and the others no-op.**

```ts
// illustrative shape: one namespaced, stable integer key per job
const withLeaderLock = (key: number, fn: () => Promise<void>) =>
  sequelize.transaction(async (t) => {
    const [row] = await sequelize.query<{ got: boolean }>(
      "SELECT pg_try_advisory_xact_lock(:key) AS got",
      { replacements: { key }, transaction: t, type: QueryTypes.SELECT });
    if (row.got) await fn(); // released at commit, so there is no unlock to leak
  });
```

The lock has three limits:

- **It gives mutual exclusion, not once-per-tick.** A replica ticking after another commits
  runs the job again; make it idempotent, or keep a run ledger on `(job, scheduled_for)`.
- **It covers only awaited work.** One backend's long sync starts un-awaited, so the lock
  covers only the kickoff.
- **Its transaction idles while `fn` works,** so `idle_in_transaction_session_timeout` (60 s
  in one pool) can end the lock under a long job. Verify before relying on it.

**Keep one job registry, scheduled in every deploy target** (`deployment.md`, 'Serverless
deploys').

## Worker-only deployments and pool maths

**A workers-off flag does not stop crons.** Turning workers off (`shouldRunWorkers`,
`backend-conventions.md`) stops BullMQ workers, but crons register at import on every process. A worker-only deployment needs its own
entrypoint (no HTTP, no sockets), and crons run in exactly one place or behind the leader lock.

**Two connection budgets must hold.** Per process: Σ queue concurrency + cron lock
transactions + HTTP headroom ≤ pool max. Across the deployment: pool max × processes ×
replicas ≤ Postgres `max_connections`. In one backend the default concurrencies sum to 79
against a pool of 100 shared with HTTP, and 100 is Postgres's default `max_connections`. It
also drives a network-bound queue and its ffmpeg queue from one variable. **Give each queue
its own variable, and never hard-code a concurrency.**

## Redis for queues

**Redis used as a queue store runs `maxmemory-policy noeviction` with AOF persistence.**
Otherwise Redis can evict job keys under memory pressure, and a restart can lose jobs and
reset job-id counters. The readiness PING is in `observability.md`, 'Startup gating'.

**Make producer connections fail fast:** `enableOfflineQueue: false` or a finite
`maxRetriesPerRequest` on Queue connections, `maxRetriesPerRequest: null` for Workers only.
With one shared options object, `queue.add` hangs rather than rejects while Redis is down
(derived from library code, not observed). The facade's catch never runs, and a request
awaiting it inside a transaction holds that transaction open until
`idle_in_transaction_session_timeout` ends the DB session, while the request itself keeps
waiting.

> **Trap:** putting rendered content or credentials in a job payload. The payload lands in
> Redis, in the queue dashboard and in any audit table that stores it. Pass ids wherever the
> worker can load the data. A job that must carry a secret, such as an OTP email, keeps it only
> in the short-lived job and never in the audit row (`otp.md`). Redaction rules:
> `observability.md`, 'Job payloads, queue audit rows and queue dashboards'.

## CPU-heavy work and push at scale

- **sharp runs on the libuv threadpool** (4 threads by default), shared with bcrypt, `fs` and
  DNS. Set `UV_THREADPOOL_SIZE` and `sharp.concurrency` deliberately, or queue the work; one
  backend re-encodes an upload up to five times inline, for moderation.
- **Run ffmpeg in a child process (`execFile`) with a timeout.** One backend streams to a
  temp file and cleans up, but sets no timeout.
- **Cap headless-browser renders** (semaphore, reused browser, or a queue). One backend
  launches a new Chromium per PDF request, inside the HTTP handler.
- **Treat any synchronous parse or serialise of a large input as blocking.** No audited
  backend uses `worker_threads`. Aggregate in SQL (`GROUP BY`) rather than hydrating rows.
- **Batch push with `sendEachForMulticast`, at most 500 tokens per call**, via the campaign
  design (token lifecycle: `push-and-sessions.md`). A mass push is also a mass refetch; the
  jitter rule is in the frontend folder's `client-contract.md`.

## Checklist

- [ ] A bulk request writes a `bulk_jobs` row, enqueues one parent after commit, returns 202.
- [ ] Children go out in ~500-row chunks (`addBulk`/`SendMessageBatch`) with deterministic ids.
- [ ] `(bulk_job_id, recipient)` is unique; every outcome and a `processed` counter are kept.
- [ ] Sends are paced by a BullMQ `limiter` or in-consumer pacing sized to the recorded
      provider rate; Lambda `maximumConcurrency` is derived from rate × send time.
- [ ] Provider limits, the owning account and nodemailer timeouts are written down.
- [ ] Side effects use claim/send/mark; `SENDING` duplicates are not acked; stale claims are reaped.
- [ ] Jobs and notification rows are created only after commit.
- [ ] Suppression is checked before enqueue; marketing mail has one-click `List-Unsubscribe`.
- [ ] SQS consumers delete only on success, bound concurrency with a semaphore, and redrive.
- [ ] Lambda SQS events set `ReportBatchItemFailures` and `maximumConcurrency`; visibility ≥ 6×.
- [ ] Account concurrency is checked before a bulk run; nothing in a Lambda is fire-and-forget.
- [ ] Every DLQ has a consumer or an alarm; users are notified once, on the final failure.
- [ ] Bulk endpoints cap ids with per-id outcomes; exports count first, never a silent `.limit`.
- [ ] Backfills default to dry run, return `remaining`, are idempotent, send nothing per row.
- [ ] Whole-table jobs page by keyset, keep a time budget, and checkpoint.
- [ ] Sending crons claim rows; the leader lock is treated as mutual exclusion only.
- [ ] Crons run in one place; Σ concurrency fits the pool and `max_connections`.
- [ ] Redis runs `noeviction`, producers fail fast, payloads carry ids, and no secret reaches
      an audit row.
- [ ] sharp, ffmpeg and headless browsers are capped, time-limited or queued.
- [ ] Push broadcasts use `sendEachForMulticast`, at most 500 tokens per call.
