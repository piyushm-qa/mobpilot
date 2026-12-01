# Observability

What a service must log and at what level; what must never reach a log line, a job
payload or a queue dashboard; how the service proves to an orchestrator that it is alive
and ready; and what must wake a person up when something quietly stops working. Most of
what follows is convention to apply going forward. Where a rule comes from something seen
in the audited backends, it says so. Neighbouring topics have their own owners, and this
file only points to them: `deployment.md` for how a rollout consumes the health check and
for the shutdown sequence, `security.md` for the fuller secrets rules, `bulk-processing.md`
for DLQ consumers and queue capacity, `api-limits-and-errors.md` for the status mapping a
5xx alarm depends on, and `data-retention.md` for how long any log, queue audit row or
audit table is kept.

---

## Structured logging

**Log a structured object, one per line, never a formatted string.** A concatenated
message like "user 4821 logged in" reads fine in a terminal and is unparseable
everywhere else — no log aggregator can filter or alert on the id without a regex that
breaks the next time someone rewords the message.

Every line should carry the same base fields:

- `timestamp` — ISO 8601, UTC.
- `level` — see below.
- `message` — short, human-readable, and stable across occurrences; the variable part
  belongs in its own field, not interpolated into the message text.
- `request_id` — generated once per inbound request and threaded through every log line
  it causes, including lines written later inside a queued job that request kicked off.
- `module` / `service` — where the line came from.

Shape to aim for (illustrative — not a specific library's actual API):

```
logger.info("event happened", {
  request_id,
  module: "widget-service",
  entity_id,
  ...other named fields
});
```

**Thread the request id through async work, not just the request/response lifecycle.**
A job enqueued from inside a request and processed later needs that same `request_id` in
its own log lines, or a support investigation dead-ends the moment the response goes out.

## Log levels

Four levels, each with one job:

- **`error`** — something failed that a human should look at. A condition the code
  already recovered from correctly is not this.
- **`warn`** — degraded but handled: a fallback path taken, a retry that succeeded, a
  non-critical integration that is temporarily unreachable.
- **`info`** — the normal lifecycle of a request or job: started, a key decision point,
  finished. Not every branch of business logic.
- **`debug`** — detail useful only while actively investigating something; off by
  default in production.

> **Trap:** Logging routine, expected failures — a failed validation, a "no such record"
> lookup, a client that hung up — at `error` trains everyone to tune the error channel
> out. The failure worth paging on gets lost in the noise of failures that are the system
> working as designed.

## What must never enter a log line

> **Trap:** a middleware that `console.log`s the bearer token on every authenticated request
> puts credentials in stdout, log aggregation and crash reports. Never log a token, a
> secret, a session cookie or an `Authorization` header value, full stop: not truncated,
> not "just for debugging", and not behind a `debug`-level guard that someone will
> eventually switch on in production.

> **Trap:** Logging the full request or response body by default is the same mistake one
> level up — a body can carry exactly the values the rule above bans, and a logger that
> dumps it whole has no way to know that. Log named, chosen fields, or run the payload
> through an explicit redaction step first.

### Validation errors carry the request

**Never log a validation error object; log each detail's `path` and `type`.** A Joi
`ValidationError` is a copy of the input, not a message about it. Joi 17 keeps the raw
value it validated in an enumerable `_original` property, and every entry in `details[]`
carries the failing field's value in `context.value`. Anything that serialises the error
writes the whole request body out: `JSON.stringify(error)`, a logger whose error
serialiser copies enumerable properties, an error tracker handed the object. That body
holds passwords, OTP codes and reset tokens. `path` and `type` (`string.email`,
`any.required`) never carry input values. Leave `details[].message` out: Joi's own default
messages for `string.pattern.*` embed the rejected value, so any field validated with
`.pattern()` (a password complexity rule, for one) puts the plaintext in the message.

> **Trap:** a validation middleware that runs `console.log(JSON.stringify(error))` when a
> schema fails. It fires only when a body fails validation — a login or reset with a
> malformed email — so tests that send wrong-but-well-formed credentials never reach it.
> In production it writes the plaintext password of everyone who mistypes their email to
> stdout, and from there to every sink and crash report downstream.

Shape to aim for (illustrative):

```ts
// illustrative shape — not copied from any repo
if (error) {
  logger.info("validation failed", {
    request_id,
    route: req.route?.path,
    fields: error.details.map((d) => ({ path: d.path.join("."), type: d.type })),
  });
}
```

| ✅ Do | ⛔ Don't |
| --- | --- |
| Log `path` and `type` for each detail, at `info` or lower | `console.log(JSON.stringify(error))`, or the error object passed as a log field |
| Log only the mapped pairs | Log `error.details` whole — every entry holds `context.value` |
| Keep validation failures out of error tracking (below) | Send the `ValidationError` object to the tracker |
| Test with a body that fails the schema and carries a recognisable password, then search the captured logs for it | Test only with wrong-but-valid credentials, which never reach this path |

**Gate:** recommended check, not yet in place. A CI grep over `src/middlewares` and
`src/helpers` fails on `JSON.stringify(err`, `JSON.stringify(error` and `console.log(err`
in validation code. A test posts a schema-failing login body with a sentinel password and
asserts the sentinel never appears in captured log output. `security-audit-playbook.md`
§12 runs the same test by hand.

### Job payloads, queue audit rows and queue dashboards

**Treat a job payload as a log line that is stored and shown on a dashboard.** A queued
job's data does not stay in the queue. The facade in `backend-conventions.md` copies it
into `queue_logs`. BullMQ keeps it in Redis until `removeOnComplete` or `removeOnFail`
clears it, and Bull Board renders it for anyone who holds the dashboard password. A
dead-letter queue keeps it for its whole retention period, and a DLQ consumer that
persists every dead letter (`bulk-processing.md`) copies it once more. Whatever a payload
carries, every one of those places holds it.

- **Keep credentials out of payloads; resolve them in the worker at send time**
  (`bulk-processing.md`, "SQS consumers", has the pattern).
- **When a job must carry a secret, redact the logged copy or skip it.** Pass ids, never
  rendered content (`bulk-processing.md`); the exception is a one-time code, which the
  worker cannot re-derive from the stored hash (`otp.md`). Write that job's audit row with
  the template name and a masked recipient, never the rendered payload, or skip the audit
  write for that job type; one backend's facade already takes a `skipLog` option. Then give
  that job type `removeOnComplete: true` and the `removeOnFail` window `data-retention.md`
  sets for secret-bearing jobs (its Redis row), so neither set keeps it on the dashboard.
- **Redact in the facade, by job type, not in each caller.** A redaction every caller must
  remember is one the next caller forgets. Keep an allow-list of job types whose payload
  may be logged as-is next to the facade; every other type is logged as its job type and
  the ids it carries, plus template name and masked recipient for a message job.

> **The failure this prevents:** someone with the queue-dashboard password opens the job
> list and reads a user's login code while it is still valid. The dashboard fails closed to
> strangers (`backend-conventions.md`), but a shared ops password is not a need-to-know
> control, and every code the audit table stored stays readable for as long as the table
> keeps it (`data-retention.md`).

## Error tracking

Connect an error-tracking service — Sentry is the one already within reach here, via the
MCP server covered in `mcp-servers.md` — only after confirming the specific service
you're touching actually reports to it; do not assume every repo in the family is wired
up the same way. Once connected, send it unhandled exceptions and caught errors worth a
human looking at, not routine 4xx responses — a validation failure is not an incident.
Whatever redaction rule you applied to logs applies here too: an exception's captured
context (headers, request body, a user object) goes through the same secret-scrubbing
before it leaves the process, not after.

## Health-check endpoint

A health check answers two different questions and should not collapse them into one:

- **Liveness** — is the process up and able to respond at all. No dependency checks;
  this must stay fast and near-unconditional, because an orchestrator restarts the
  process when this one fails.
- **Readiness** — can the process actually serve traffic right now. This is where
  dependency checks belong: database reachable, queue reachable, any hard external
  dependency the service cannot function without.

Shape to aim for (illustrative):

```
GET /health/live  -> 200 if the process is running, nothing else
GET /health/ready -> 200 only if DB + queue (+ required externals) all respond
                  -> 503 otherwise, with a short per-dependency status, no internals
```

Keep the response body minimal — a dependency name and an up/down, not a stack trace, a
connection string or the environment name (one backend's health route returns its
`NODE_ENV`). This endpoint is often reachable without authentication, so it must not
become its own information leak. Mount it ahead of any rate limiter, auth middleware or
maintenance gate (`backend-bugs.md`, `maintenance-mode.md`), and keep a passing check silent: it runs every few seconds, and a log
line per probe buries everything else.

> **The failure this prevents:** a health check that only confirms the process is
> running gets pointed at by a deploy pipeline's rollout gate. An instance whose database
> connection has died still returns 200, so traffic keeps routing to it while every real
> request fails.

### Startup gating

**Never start listening when the primary database failed to connect.** Exit non-zero, or
keep retrying the connection with the port closed, and let the orchestrator restart or
hold the instance. A process that listens without its database fails every real request.
It also passes any health check that does not touch the database, so it attracts traffic.

> **Live bug — do not copy this:** in one backend at the time of writing, the starter
> template that new backends are cloned from, startup catches a failed database connection,
> logs a warning and listens anyway, and its health route returns 200 regardless. A backend
> cloned from it starts with both halves unless it changes them.

**Decide for each dependency whether it is required, and let the answer gate both startup
and readiness.** In another backend, the connect code for its second datastore throws
"cannot start without it" when the connection string is unset, and the server catches that
and starts anyway. A required dependency that fails is fatal at startup and a 503 at
readiness. An optional one degrades a named feature and logs at `warn`, never silently.
During a planned maintenance window, readiness does not fail on the dependency the window
takes down, so the gate's 503 + `MAINTENANCE` reaches clients (`maintenance-mode.md`).

**Wire the probe of every required dependency into readiness, and alarm on the rest.**
Redis is required when producers await an enqueue in request paths. One backend defines a
Redis probe that nothing calls. The probe uses a single shared client, so repeated checks
do not leak sockets. The backend's health route is a static 200. Its queue producers share
the workers' never-give-up Redis options. Analysis of the library code, not an observed
outage, says an enqueue while Redis is down then hangs instead of failing. Every request
that awaits one hangs with it, while health keeps answering 200. Where Redis is required
in that way, readiness that PINGs Redis makes that outage visible. The producer-side fix, failing fast, is in `bulk-processing.md`.

**Fail readiness first when shutdown starts.** On `SIGTERM`, flip a flag so readiness
returns 503 while in-flight work drains. `deployment.md` owns the rest of the sequence.

## Alerting and dead-man switches

Logs record what happened; alerts decide whether anyone finds out. The failures that do
the most damage are the quiet ones: a job that stops running, a queue nobody drains, a
throttle that never reaches the app's log. `security-audit-playbook.md` §12 covers alerts
on abuse patterns (bursts of failed logins or OTP sends), and `external-apis.md` covers
volume alarms on paid APIs. This section is the operational set.

**Declare alarms as code, in the same deploy config as the resource they watch.** A new
queue or scheduled function then ships with its alarm, and a review can see a missing one.
One serverless backend declares its whole alarm set beside its queues and functions.
Another declares no alarms in its deploy config, and its email DLQ has neither a consumer
nor an alarm there. Whether an alarm exists outside that config was not verified.

Every backend needs the equivalent of these; the throttle and invocation rows are
serverless metrics, and a long-running process uses the heartbeat check below instead.

| Signal | Alarm when | Why it matters |
| --- | --- | --- |
| DLQ depth | > 0 | Each message is a job that used up its retries. Once a consumer drains the DLQ (`bulk-processing.md`), this alarm catches only that consumer failing, so the consumer must page by itself |
| Age of the oldest queued message | above normal latency for two periods in a row (300 s in one backend) | Workers are down or falling behind while nothing errors |
| Scheduler invocations | fewer than one in twice the schedule interval, **missing data treated as breaching** | The dead-man switch: a job that stops running produces no error to alarm on |
| 5xx rate | above a small share of requests (1 % in one backend), measured at the gateway or load balancer | The failure rate the client sees, including errors the app never logs |
| Platform throttles | > 0 | A throttle reaches the client as a gateway 500 and never reaches the app |
| Worker or job-handler errors | > 0 in the period | A job is failing, possibly on every attempt |
| Stuck webhook events | received but not processed after a set time | The provider's state and yours are drifting apart |
| Unknown provider event types | once a day, as a digest, not a page | One unknown type is not an incident; a type nobody handles is a gap |

**Treat missing data as breaching on every dead-man switch.** A dead-man switch alarms on
the absence of a signal. An alarm that reads "no data" as fine never fires for a scheduler
that stopped. A job that was never scheduled in the deploy target has no function and no
metric at all; only a per-job last-success heartbeat, checked from outside, catches it.
`deployment.md` records a backend where cancelled users kept a paid tier because a
required daily job never ran. A long-running process has no platform invocation metric, so have each job record
its last successful run, and check that timestamp's age from outside the process. A check
inside the process stops when the process does.

Shape for a serverless scheduler (illustrative):

```yaml
# illustrative shape, CloudFormation resource syntax
JobSchedulerNoInvocations:
  Type: AWS::CloudWatch::Alarm
  Properties:
    Namespace: AWS/Lambda
    MetricName: Invocations
    Dimensions:
      - Name: FunctionName
        Value: <scheduler function>
    Statistic: Sum
    Period: 1800                 # twice a 15-minute schedule
    EvaluationPeriods: 1
    Threshold: 1
    ComparisonOperator: LessThanThreshold
    TreatMissingData: breaching  # silence is the failure
    AlarmActions:
      - !Ref OpsAlerts
```

**Measure 5xx where the client sees it, and alarm on throttles separately.** A gateway 502
or 504 and a platform throttle never pass through the app (`api-limits-and-errors.md`), so
an alarm built on the app's error log misses them. A throttle never reaches the app and
leaves the function error metric flat, so alarm on it separately (`bulk-processing.md`,
"Lambda event sources").

**Fix the status mapping before trusting a 5xx alarm.** A rejected CORS origin or a
malformed body mapped to 500 inflates it into noise that people learn to ignore. A
database outage mapped to 400 hides from it entirely. The mapping is in
`api-limits-and-errors.md`, and the level rules above keep `error` worth reading.

**Deliver every alert to more than one person.** One backend's alarm topic subscribes only
the first address in its admin list, so a single inbox is the whole alerting path. The same
backend's application-level alert service mails every active admin. Subscribe a group
address or a rotation. Check that each subscription has been confirmed in every stage: an
email subscription delivers nothing until someone confirms it.

> **Live bug — do not copy this:** in one backend at the time of writing, a failed job
> stays in the queue's failed set and is marked `FAILED` in `queue_logs`, and at most a log
> line records it. No alarm fires, nothing pages, and the process runs no error tracker. The audit row makes the failure findable; nothing makes it found.

**Ship production logs to a sink developers can reach.** Logs that only the deploy pipeline
can read are not logs. In one backend at the time of writing, production runs on a single
host whose logs no developer can reach, because the only SSH key lives in a CI variable.
There is no central sink and no alerting. Its operational endpoints return stage-tagged
diagnostics in the HTTP response, because that is the only place anyone can read them. Use
a sink with access control, search and alerting on log patterns, and set its retention
explicitly. An unset log-group retention keeps everything forever, and the window belongs
in `data-retention.md`.

## Audit and auth-event logs

**Record security-relevant events in an append-only table, not only in the log stream.** A
log sink keeps a line for its retention window and shows it to whoever can reach the sink,
and an investigation needs more than that. Sign-ins and failed sign-ins, OTP outcomes, SSO,
session and device approvals, role and status changes, and payment-detail changes belong
in an audit or auth-event table. One backend's audit table records sign-in, OTP, SSO,
session, device-approval, role, status and payment-detail events. It masks bank account
numbers to the last four digits, and each row is written inside the same database
transaction as the change it records.

**Write a state-change event in the change's transaction, and a failure event outside the
request transaction.** A role, status or payment-detail change is recorded in the same
transaction as the change, so the two commit or roll back together. A failed sign-in, a
wrong or exhausted OTP, a throttle or a failed SSO is written outside the request
transaction, so a rollback cannot erase it (`otp.md`).

- **Record actor, action, old and new values, IP and UA on every event kind.** The same
  backend leaves IP and UA off one of its financial-change events.
- **Take the client IP only from the trusted-proxy parsing in `security.md`.** Another
  backend's audit rows record the left-most `X-Forwarded-For` entry, parsed by hand, which
  a client can forge whenever the proxy appends to a client-supplied header.
- **Enforce append-only in the database, not by convention.** One backend calls its audit
  log append-only, but its repository still exports a delete helper, and no migration
  revokes `UPDATE` or `DELETE` or adds a trigger. Nobody calls the helper yet, and nothing
  stops the first caller. Revoke `UPDATE` and `DELETE` from the application's database
  role, and run the retention purge in `data-retention.md` under a separate maintenance
  role; or make the trigger reject every `UPDATE`, and any `DELETE` of a row still inside
  its retention window.
- **Never treat the queue audit table as an audit log.** `queue_logs` records jobs, not who
  did what, and under the payload rule above its secret-bearing rows are redacted anyway.
- **Keep auth-event rows free of secrets.** Their fields for OTP outcomes are in `otp.md`,
  and how long any of these rows lives is in `data-retention.md`; this file sets no window.

---

## Closing checklist

- [ ] Every log line is a structured object with `timestamp`, `level`, `message`,
      `request_id`, and a module/service field — never a formatted string.
- [ ] A request id is generated once and threaded through every log line it causes,
      including async work queued from it.
- [ ] Log level matches the four definitions above — expected, handled conditions are
      not `error`.
- [ ] No token, secret, session cookie, or `Authorization` header value is ever logged,
      in any field, at any level.
- [ ] Request and response bodies are logged as named, chosen fields — never dumped
      whole.
- [ ] No validation error object is logged, serialised or sent to error tracking. A
      failed validation logs each detail's `path` and `type` only.
- [ ] No credential travels in a job payload; the worker resolves it at send time.
- [ ] A job that must carry a secret is redacted or skipped in `queue_logs` through an
      allow-list in the facade, and removed from Redis on completion and on failure, so
      the queue dashboard never shows it.
- [ ] Error tracking is confirmed connected, not assumed, before relying on it, and its
      captured context goes through the same redaction as logs.
- [ ] The health-check endpoint separates liveness from readiness, and readiness
      actually checks the dependencies that matter.
- [ ] Health routes sit ahead of any limiter, auth or maintenance gate, return no
      environment name, and stay silent when they pass.
- [ ] The process never listens when the primary database failed to connect, and every
      required dependency gates both startup and readiness.
- [ ] Every required dependency's probe, including Redis where requests await an
      enqueue, is wired into readiness; optional ones alarm instead; readiness returns 503
      as soon as shutdown starts (`deployment.md`), but not for a dependency a planned
      maintenance window takes down (`maintenance-mode.md`).
- [ ] Alarms are declared as code for DLQ depth > 0, oldest-message age, scheduler
      invocations with missing data treated as breaching, 5xx rate at the edge, throttles
      and job-handler errors.
- [ ] Each job in a long-running process records its last successful run, and something
      outside the process alarms on its age.
- [ ] Stuck webhook events raise an alert, and unknown provider event types arrive as a
      daily digest.
- [ ] Every alert reaches more than one person, and every subscription is confirmed in
      every stage.
- [ ] Production logs reach a sink developers can search, with an explicit retention
      window from `data-retention.md`.
- [ ] Security-relevant events go to an append-only audit table, with the IP taken from
      trusted-proxy parsing. Retention is in `data-retention.md`.
- [ ] State-change events are written in the same transaction as the change; failure
      events are written outside it (`otp.md`).
- [ ] The audit table's append-only rule is enforced in the database, and every event
      kind records actor, action, old and new values, IP and UA.
