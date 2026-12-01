# Deployment and CI/CD

This file covers how a merged change becomes a running process and how that process
stops. It includes the pipeline shape and what the pipelines here actually run,
environment promotion and separation, environment-gated controls, migrations at deploy
time, graceful shutdown, how a rotated secret reaches running processes, rollback, and
backups. Other files own the neighbouring topics, and this file only points to them:
- `security.md`: where secrets live, what to do after a leak, and the two-lock rule for
  dev backdoors.
- `backend-conventions.md`: the queue and cron conventions.
- `bulk-processing.md`: Lambda and SQS runtime rules, cron leader locks, worker-only
  deployments, connection-pool math and backfill recipes.
- `observability.md`: liveness versus readiness, and alerting.
- `data-retention.md`: retention windows.
- `sessions-and-tokens.md`: the token side of signing-key rotation.
- `maintenance-mode.md`: kill switches and feature flags.
- `multi-client.md`: release order for client builds already in the field.

The pipeline shape below is still a principled skeleton. Neither pipeline examined in
the audit of these backends runs all of it. "What the pipelines here actually do"
records how far each one falls short. Treat the skeleton as the target and those gaps
as the starting point. Fill in the stage names with whatever CI system a given repo
actually uses.

---

## Process manager and configuration

Two facts already established elsewhere govern every deploy decision here:

- **The reference backend's deploy topology is single-instance, fork mode, and at least
  one background system depends on that structurally.** `backend-conventions.md`'s crons
  section covers it: cron registration happens on every process that loads the server,
  so a second instance double-runs every job. Read that section before scaling to more
  than one instance, and give any job that must not double-run its own guard first. The
  guard recipes are in `bulk-processing.md`: an advisory-lock leader election and what
  it does not cover. Other backends differ; see "Count processes" below.
- **The process manager's config file is tracked in git, and that has already leaked
  secrets in this family of repos.** `security.md`'s secrets section has the full
  remediation. Kubernetes manifests and `serverless.yml` are deploy config too, and the
  same rule applies to them. See `security.md`'s `serverless.yml` Trap. Read
  `security.md` before touching any of them.

**Pin the Node the process manager runs.** In cluster mode pm2 starts the app on its daemon's Node,
not on the one the deploy built with. Fork mode with a pinned interpreter, and the delete → start →
save deploy, are in `runtime-and-dependencies.md`.

**Count processes, not `instances`.** One backend runs `pm2-runtime` inside Kubernetes
pods. Its real process count is `instances` × pod replicas. A manifest with
`replicas: 2` doubles every cron, every in-process cache and every per-process limiter,
even at `instances: 1`. Record the real replica count and pm2 mode for each environment
in the repo's own notes. In the backend where this was checked, neither value could be
read during the audit, so verify both before relying on them. Before raising either
number, redo the connection-pool arithmetic in `bulk-processing.md`.

> **Trap:** Bumping `instances` above 1 to handle load, without first checking what was
> written assuming exactly one process. Nothing enforces single-instance at runtime — it
> is a convention encoded in a config value, so scaling out silently breaks anything
> built against the old assumption instead of failing loudly.

---

## Pipeline shape

A generalized stage skeleton — illustrative shape, not one repo's actual CI file:

```
build:      install dependencies, compile/transpile
typecheck:  full type check (tsc --noEmit), zero errors — a gate, never a warning
test:       unit + integration suite — a red suite blocks the rest of the pipeline
migrate:    apply pending migrations once, from the pipeline — never from a request
deploy:     ship the build artifact, restart via the process manager, wait on readiness
```

**Order is load-bearing, not cosmetic.** Typecheck and test both gate before anything
touches a real environment, so a broken build never reaches a database or a running
process. Migrate runs after tests pass but before the new code goes live, because code
that assumes a column or table exists must never boot against a schema that doesn't have
it yet.

**Every stage after build must be able to fail loudly and stop the pipeline** — a stage
that logs an error and continues, the same shape as the silent-failure-swallowing
anti-pattern in `design-patterns.md`, turns a deploy problem into a production one.

**A transpile is not a typecheck.** A build that compiles with swc or esbuild removes the
types without checking them. One backend builds this way and has no separate typecheck
stage, so a type error reaches the image. Run `tsc --noEmit` as its own gate.

**Gate the rollout on readiness, not on a static 200.** Two of these backends ship
Kubernetes manifests with no liveness or readiness probe. Two backends' `/health`
returns 200 without touching a dependency, and one of them, the starter template, also
boots when its database connection failed (`observability.md`, "Startup gating"). A
rollout gated on that proves only that a process started. `observability.md` owns the
live/ready split.

**Never print deploy config into a job log, and never pass a password on a command
line.** CI logs are retained, and everyone with pipeline access can read them. A deploy
step that `cat`s a manifest publishes every value in it. A step that pipes a password
through `echo … | sudo -S` on a remote host puts that password in the host's process
list.

---

## What the pipelines here actually do

The skeleton above is the target. Measured against it:

| Backend | What its pipeline does | Gap against the skeleton |
| --- | --- | --- |
| A containerised backend | CI per branch, development and UAT only: build, then deploy. It builds a Docker image, pushes it to a registry, copies the manifest over SSH and runs `kubectl apply`. The runtime is `pm2-runtime` inside the pods. | No typecheck, test or migrate stage. The swc build does not type-check. The image is rebuilt per environment, and development dependencies ship in it. Migrations run from an HTTP route (see "Migrations at deploy time"). The CI file has no production job, and where production deploys are defined was not found, so verify before relying on this. |
| A mixed-mechanism backend | Three environments, three mechanisms. Development and UAT deploy from Kubernetes manifests, and UAT's CI job is commented out. Production copies files to a VM and restarts pm2. | CI never migrates. A single flag lives in five places: three pm2 blocks and two manifests. The production `pm2 restart` has no `--update-env`. Production process logs are reachable only through an SSH key held in a CI variable, and there is no central log sink. |
| Two serverless extension backends | Lambda functions, SQS queues and scheduled functions, all defined in `serverless.yml`. One backend keeps per-environment values (including `NODE_ENV`) inline in that file. The other hydrates secrets from a parameter store at cold start. | Inline values ride branch merges, and one merge nearly carried development's values onto the production branch (see "Environment separation"). Their CI stages were not examined. One account's Lambda concurrency quota is recorded as shared by both products' development and production functions. That was measured from one side only, so verify it. |
| The starter template | A Kubernetes manifest with `replicas: 1` and no probes. | Static-200 health and boot without a database (`observability.md`); a backend cloned from it inherits both unless it changes them. |

Neither of the two pipelines whose CI was examined runs all five stages. One runs no
typecheck, test or migrate stage at all, and the other never migrates from CI. The
skeleton's order is therefore not a description of any current pipeline. It is the fix
list.

---

## Environment promotion

**A change earns its way through environments in order — dev, then staging, then
production — and nothing skips straight to prod.** Dev is where a change is expected to
be broken sometimes; staging exists specifically to catch what dev can't, so it needs to
resemble prod closely enough for that to work.

**Promote the build artifact, not the source.** Staging and prod deploy the exact build
that was tested; rebuilding per environment means what passed the pipeline is not
provably what ships, which defeats the point of having gates at all.

> **The failure this prevents:** a dependency resolves to a different version between a
> staging build and a prod build taken from the same commit at different times, and the
> bug staging was supposed to catch never reproduces there.

> **Live bug — do not copy this:** in one backend at the time of writing, the
> development and UAT images are built separately from two Dockerfiles that differ in
> one line, the pm2 app name. Make that name, and every other per-environment value, a
> runtime input to one image.

> **Trap:** Letting staging's config shape drift from prod's — a different Node version,
> a different `instances` setting, a migration applied in one but not the other. A green
> staging deploy only means something if staging is actually a rehearsal of prod, not a
> separate environment that happens to share a name.

**When a backend change must reach installed mobile or extension builds, deploy the
backend first.** Release order and additive-only fields are covered in
`multi-client.md`.

---

## Environment separation

`security-audit-playbook.md` §13 asks whether a development setting can reach
production. This section covers how that happens in practice, and the mechanics that
stop it.

**Inline per-environment config must not ride a branch merge.** Some tracked files hold
per-stage values inline, such as `NODE_ENV`, API URLs, database URIs and provider keys.
`serverless.yml` is the common case. When the development branch merges into the
production branch, it brings its values along. Keep per-stage values out of any file
that merges. Use a per-stage parameter store or secrets manager, or per-stage files that
no merge touches. Diff every environment key as an explicit step of the production
merge review.

> **The failure this prevents:** a merge from the development branch carries
> development's `NODE_ENV` and API URL onto the production branch. One backend caught a
> merge like this by hand, before the merge commit. Consider a backend whose gates read
> `!== "production"`. With `NODE_ENV` reverted to `development`, its CORS allows any
> origin and it logs one-time sign-in codes. See "Environment-gated controls" below.

**List every place a flag lives, and which deploy path reads each.** In one backend, a
single flag lives in five places across three deploy mechanisms: three pm2 environment
blocks and two Kubernetes manifests. Changing only one of them is the usual miss. Keep a
table in the repo that maps each flag to its file, environment and deploy path, and
update it in the same change that adds the flag.

**`pm2 restart` needs `--update-env`.** pm2 restarts a process with the environment it
was started with. Without `--update-env`, a value edited in the ecosystem file or the
shell never reaches the process, and the deploy still looks successful. One backend's
production restart omits the flag at the time of writing.

**Share nothing stateful between development and production.** An environment that
holds real client data counts as production for this rule, whatever it is called.

| Shared resource | What goes wrong |
| --- | --- |
| Storage bucket | A development bug, or a leaked development credential, reads or deletes objects that belong to real users |
| Database cluster | A development load test or runaway query degrades production |
| Database user | A development credential is a production credential, and revoking it breaks both |
| Account-level quota (e.g. Lambda concurrency) | Development traffic throttles production. On one account the throttle surfaced as a gateway `500 {"message":"Internal server error"}` with no application log line |

> **Trap:** treating separation as a cost to defer. Every shared resource in the table
> turns a development incident into a production one. Splitting a shared database user
> or cluster later means a credential rotation and a data migration under load.

**Non-production email, SMS and push go to an allow-list or a redirect-all.** A
non-production environment that holds real contacts reaches real people. Turning a
channel off entirely is the blunt version. An allow-list of team addresses and numbers
lets QA exercise the real flows. A "fake" SMTP service with a public web reader is a
public page: anything sent there can be read by anyone. The switches that suppress a
channel are covered in `maintenance-mode.md`.

**Production data fixes carry an environment interlock.** Sometimes production cannot
be reached from a developer machine, for example because the database is VPC-private or
the runtime image has no dev tooling. One backend handles this with token-guarded ops
endpoints. Each command requires a `target` equal to the process's own `NODE_ENV` and
returns 409 otherwise. The interlock is the deployment-relevant part: a command meant
for UAT cannot run against production through a wrong URL. The rest of the recipe (ops
token that fails closed, advisory lock, dry run by default, bounded runs, a `remaining`
count, idempotent re-runs) is in `bulk-processing.md`, "Ops backfills, silence and
coalescing".

---

## Environment-gated controls

`security.md` owns the rule: two locks for a static OTP, and every other `NODE_ENV` gate
written as an allow-list of open environments, with an unset value meaning production
(static-OTP specifics: `otp.md`). This section is the deploy-side mechanics and check.

> **Trap:** a config module that defaults `NODE_ENV` to `development`, plus gates
> written as `if (env === "uat" || env === "production") protect()`. Now consider
> `staging` (a name the same repo's database config defines), `prod`, or an unset
> variable. Any of them serves the API docs without a password. An unset variable also
> becomes `development`, and the webhook route, which relaxes on `development` or
> `test`, then accepts unsigned requests whenever its signing secret is also unset.
> Nothing about the deploy looks wrong.

```ts
// Illustrative shape, not copied from any backend.
const OPEN_ENVS = new Set(["local", "test"]);
const env = process.env.NODE_ENV ?? "production";   // unset → most restrictive
export const isOpenEnv = OPEN_ENVS.has(env);
```

| ⛔ Fails open | ✅ Fails closed |
| --- | --- |
| `NODE_ENV ?? "development"` | `NODE_ENV ?? "production"`, or refuse to boot when unset |
| `if (["uat", "production"].includes(env)) requireDocsAuth()` | `if (!isOpenEnv) requireDocsAuth()` |
| `if (env !== "production") allowAnyOrigin()` | `if (isOpenEnv) allowAnyOrigin()` |
| `if (env === "development" && !secret) skipSignature()` | `if (!secret) reject()`. A local bypass needs a second, explicit variable as well as `isOpenEnv` |

**Gate:** recommended check. Search source for `NODE_ENV` comparisons (`=== "production"`,
`!== "production"`, `.includes(` over environment names) and for a `development` default
in the env config. Every hit that relaxes a control must read as membership of the open
set.

---

## Migrations at deploy time

**The migrate stage only ever adds a new migration — it never edits one that has already
run in any environment.** This is `database-conventions.md`'s never-edit-a-run-migration
rule, extended from a single database to every environment a migration has touched: a
migration runner tracks which migration names have run, not their contents, so rewriting
a migration that already ran in dev and re-deploying to staging applies the edited
version only where it hasn't run yet — dev and staging silently end up on different
schemas under the same migration history. Add a new migration instead, following
`database-conventions.md`'s own template for altering a table.

> **The failure this prevents:** two environments hold different schemas under
> identically-named migration history, and nothing about the pipeline notices, because
> the migration runner only checks off names, not contents.

**Prefer additive migrations over ones that remove or rename what the previous code
version still reads.** A migration that drops a column while the previous release is
still serving traffic — during a rolling deploy, or because a rollback is needed — breaks
the moment either process touches that column. Add the new shape first, move code over to
it, and remove the old shape in a later migration once nothing depends on it.

**Migrations run once per release, from the pipeline, and never from a request.** There
are two acceptable triggers:
- a pre-deploy CI stage that runs the new image's migration command against the target
  database;
- a Kubernetes Job, or an equivalent one-off task, created from the same image before
  the Deployment rolls. Use this where the database is reachable only from inside the
  cluster or VPC.

Either way, the migration runs exactly once. A non-zero exit fails the pipeline, and it
finishes before any new pod takes traffic. Take the pre-migration snapshot first (see
"Backups and restore").

> **Live bug — do not copy this:** in one backend at the time of writing, migrations run
> from an authenticated `GET` route. The route shells out to the migration CLI inside
> whichever pod the load balancer picks. The route's bearer check is constant-time and
> fails closed. That makes the route authenticated. It does not make it a deploy step.

What goes wrong with a migration behind an HTTP route:

- **It sits outside the pipeline's order.** New code can be serving before the schema it
  needs exists. If nobody calls the route, the migration never runs.
- **Two calls can land on two pods and start two runs at once.** Whether the runner
  guards against concurrent runs was not verified, so do not rely on it.
- **Its output and exit code live in one pod's log and one HTTP response.** The request
  timeout bounds them, and the pipeline never sees them.
- **`GET` is the method clients, proxies and load balancers treat as safe to retry,** so
  one authenticated call can run the migration CLI again without anyone deciding to.
- **The runtime image must ship everything the CLI needs**, even though nothing else in
  production uses it.

| ⛔ | ✅ |
| --- | --- |
| `router.get("/commands/migrate", auth, () => exec("npx sequelize-cli db:migrate"))` | A `migrate` stage, or a Kubernetes Job from the release image, that runs before rollout |
| Running the migration by hand after the deploy "when someone remembers" | The pipeline fails if the migration fails, and the rollout never starts |

**Gate:** recommended check. `grep -rnE "db:migrate|sequelize-cli" src/` returns no hit
inside a route, controller or service. Migration commands appear only in the pipeline
definition or a Job manifest.

---

## Graceful shutdown

`backend-conventions.md` gives the queue half of the order: workers, then queues, then
Redis, then the database. This section is the whole sequence a process runs on
`SIGTERM`. It also covers the deploy-side settings that decide whether that sequence
gets to finish.

**On `SIGTERM`, stop taking new work before finishing old work, and close each
dependency only after everything that uses it has stopped.** The order:

1. **Fail readiness.** Flip a flag so `/health/ready` returns 503, and the load balancer
   or Kubernetes stops sending new requests. `observability.md` owns the endpoint. In
   Kubernetes, a short `preStop` sleep gives the endpoints time to drop the pod before
   the process starts closing.
2. **`server.close()`.** Stop accepting connections and let in-flight HTTP requests
   finish. Call it, but do not wait on it before step 3: `server.close()` resolves only
   when every connection has ended, upgraded WebSocket connections included.
3. **`io.close()`.** Close socket.io, or any raw WebSocket server, so clients reconnect
   to a live instance. A raw `ws` server's `close()` leaves open clients connected; call
   `terminate()` on each client first.
4. **Stop the crons.** Stop every scheduled task, so no tick starts work against pools
   that are about to close.
5. **Workers, then queues, then Redis.** This is `backend-conventions.md`'s order. For
   an SQS poller: stop receiving, let the current long poll return, then drain in-flight
   handlers.
6. **Then the databases.** Close every database the process holds, primary and
   secondary.
7. **Exit.**

Run all of it under one deadline, shorter than whatever kills the process.

```ts
// Illustrative shape, not copied from any backend.
const SHUTDOWN_DEADLINE_MS = 25_000; // below kill_timeout / terminationGracePeriodSeconds
let shuttingDown = false;
export const isReady = () => !shuttingDown && dependenciesUp();

async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;                          // 1. readiness now fails
  const deadline = setTimeout(() => {
    logger.error({ signal }, "shutdown deadline hit; exiting with work in flight");
    process.exit(1);
  }, SHUTDOWN_DEADLINE_MS);
  deadline.unref();

  const httpClosed = closeHttpServer(httpServer); // 2. stop accepting; do not await yet
  await io?.close();                             // 3. disconnects sockets, then closes the attached server
  await httpClosed;                              // in-flight HTTP requests done
  stopAllCronTasks();                            // 4. no new ticks
  await stopWorkers();                           // 5. pollers stop receiving, drain in-flight
  await closeQueues();
  await redis?.quit();
  await closeConnectionDB();                     // 6. every database, last
  await closeSecondaryDB?.();
  clearTimeout(deadline);
  process.exit(0);                               // 7.
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
```

**Never close a database while a handler that uses it is still running.** This matters
most for a handler whose failure path repeats a side effect.

> **Live bug — do not copy this:** in one backend at the time of writing, `SIGTERM`
> closes the database first, then waits for the queue pollers. It never calls
> `server.close()`, and it ends with `process.exit(0)`. A mail handler that is still
> running when the pool closes sends the email, then throws on the "mark sent" write.
> That write sits inside the same `try` as the send, so the retry loop sends the email
> again, up to three times. The "release the claim" write then fails as well, so the
> idempotency row stays in its in-progress state. Meanwhile the poller cannot return
> until its 20-second long poll does.

None of the four long-running backends whose shutdown code was read closes its HTTP
server. Besides the one in the Live bug above:
- One has the queue half in the right order, but never closes socket.io. Its node-cron
  tasks keep firing after the database has closed, and there is no deadline.
- One has no `SIGTERM` handler at all. It also runs a raw WebSocket server that nothing
  ever closes.
- The starter template closes only the database. Its message-broker connection,
  socket.io and the HTTP server stay open, and unacked messages are redelivered on
  restart.

**Budget the drain, then set the kill timeout above it.** The drain deadline must cover
the worst-case unit of work already in flight:
- **One long poll.** An SQS poller blocked in a 20-second receive cannot notice the close
  until the receive returns.
- **The longest handler, including its in-handler retries and SMTP timeouts.** One
  backend's migration notes say a mail send can run about 90 s (`bulk-processing.md`,
  "SQS consumers").
- **In-flight HTTP requests.** Server timeouts bound these; see `api-limits-and-errors.md`.

If the worst case is longer than you can wait, make the work resumable rather than
raising the timeout indefinitely. The idempotency ledger with a stale-claim reclaim is
in `bulk-processing.md`.

| Runs under | What ends the drain | Default | Set it to |
| --- | --- | --- | --- |
| pm2 | `kill_timeout`, then a hard kill | Short: 1.6 s according to pm2's documentation. This was not verified in a repo. One backend sets no `kill_timeout` in any of its three environment blocks | Above the drain deadline |
| Kubernetes | `terminationGracePeriodSeconds`, which `preStop` counts against | 30 s | Above `preStop` + the drain deadline |
| `pm2-runtime` in a container | Both of the above, and PID 1 must forward the signal | — | Verify that PID 1 forwards `SIGTERM`. Run the binary directly, `CMD ["pm2-runtime", "ecosystem.config.js", "--only", "<app>"]`, with no `sh -c` wrapper in either `CMD` form. One backend wraps it in `sh -c`, and whether its signal arrives was not verified |

**Treat every restart path as a shutdown.** Deploys, `max_memory_restart` and rolling
updates all stop processes; each one runs this sequence only if the kill timeout lets
it. With a short kill timeout,
a memory restart kills a send mid-flight. A rolling update also runs old and new pods
side by side for a moment, so during that window a queue has two consumers. Design the
consumers for that; see `bulk-processing.md`.

> **The failure this prevents:** a kill timeout shorter than the drain turns every
> deploy into a crash. The handler is killed between "claimed" and "marked sent", so the
> claim is never released. Every redelivery then sees the claim and skips, and the
> message is silently never sent. The DLQ never sees it either.

---

## Secrets rotation mechanics

`security.md` owns where secrets live and what to do after a leak: rotate everything.
This section covers the mechanics. Once a new value exists, it has to reach every
running process. A signing key also has to rotate without invalidating every token at
once.

**Know, per runtime, what makes a new value live, and do that as part of the rotation.**

| Where the value is read | When a running process sees a new value |
| --- | --- |
| pm2 ecosystem `env` block or the shell | Only after `pm2 restart … --update-env` or a fresh start. A plain restart keeps the old environment |
| Kubernetes manifest `env` | Only in pods created after the change, which means a new rollout |
| Lambda, hydrated from a parameter store at cold start | Only in new containers. A warm container keeps its cached value until the platform recycles it, which you cannot schedule, so redeploy to force every container onto the new value |
| `provider.environment` in `serverless.yml` | On deploy. Where cold-start hydration does not overwrite keys already set, as in one backend, an inline key here wins over the parameter store, so rotating the store alone changes nothing |
| A credential copied into a queued message | Never. The message carries the old value until it is consumed. Resolve it at use time instead (`bulk-processing.md`, "SQS consumers") |

Lazy, fail-closed secret reads with no `|| "default"` fallback: `security.md`'s secrets
section, and `external-apis.md` for API keys.

**A blank value is not an unset one.** A parameter left blank uploads as `""`.
`Number(process.env.X ?? 30)` then reads `0`, because `??` only catches `undefined` and
`null`. Check for the empty string explicitly.

**Quote large numbers in YAML.** In one backend, the YAML parser silently rounded an
unquoted large integer in `serverless.yml` before the process ever saw it.

Secrets inline in `serverless.yml`'s `provider.environment` or a manifest's `env` are
covered by `security.md`'s `serverless.yml` Trap. Inline values also ride branch merges
(see "Environment separation").

**Rotate a JWT signing key in three deploys, not one.** None of the five backends
checked uses a `kid` header or verifies against two keys, so a one-step rotation
invalidates every token signed with the old key at once. Where the refresh token is
itself a JWT under that key, that is a mass logout. With opaque refresh tokens, clients
silently refresh (`sessions-and-tokens.md`). The token-side design, a `kid` per key and
per-audience secrets, is in `sessions-and-tokens.md`.

The first deploy that adds a `kid` must verify a token with no `kid` against the current
key until the longest-lived such token has expired. Rejecting a missing `kid` on that
deploy invalidates every token in flight. The deploy sequence:

| Deploy | Signs with | Verifies with (selected by `kid`) |
| --- | --- | --- |
| 1 | current | current + next |
| 2 | next | next + current, now the previous key |
| 3, after the longest-lived token signed with the old key has expired | next | next only |

Why the order matters: every running process must be able to verify a new-key token
before any process issues one. With rolling deploys and several instances, a one-step
switch means some instances issue tokens that others still reject. The overlap between
deploys 2 and 3 must be at least the lifetime of any token signed with the old key.

> **The failure this prevents:** a planned rotation done by swapping one env value.
> Every token signed with the old key dies at once, which is a mass logout wherever
> refresh tokens are JWTs under that key. During the rollout, instances on the new value
> and on the old one reject each other's tokens.

A *leaked* key is the exception. There you want the old key rejected immediately, and a
mass logout is the correct outcome. The three-deploy sequence is for planned rotation.

---

## Rollback

**A rollback reverts the deployed artifact, not the database, by default.** Code is cheap
to revert; a migration's `down` is rarely safe to run once real writes have landed
against the new schema. A skeleton to fill in per pipeline:

1. Identify the last known-good build, commit, or tag.
2. Redeploy that exact artifact through the same pipeline path — not a hand-edited copy
   of it.
3. Restart via the process manager and confirm readiness passes.
4. Only run a migration's `down` if the new migration is confirmed to be the actual
   cause and its `down` has been verified safe against current data — otherwise leave the
   schema forward and fix forward with a new migration.

> **Trap:** Rolling back the code while assuming the schema is automatically safe to run
> the previous version against. It only is if migrations were written additive-first, per
> the rule above — that is what makes this rollback skeleton viable at all.

---

## Backups and restore

The rollback skeleton reverts code and leaves the schema forward. When the data itself
is damaged, the way back is a backup. This section makes sure one exists.

**Verify automated backups or point-in-time recovery (PITR) per environment, by looking
rather than assuming.** Two backends' deploy notes mention backups. In neither was any
automated backup, PITR or restore-drill configuration visible in the repo. Whether the
managed databases have PITR enabled was not verified. Check the provider console for
each environment. Write the backup retention and the recovery window into the repo's
notes, and re-check them after any infrastructure change.

**Snapshot before every migration and every backfill.** One backend's deploy protocol
starts with a `pg_dump` of the target database. Its data backfills are separate steps
that need sign-off, and each ships with a byte-exact rollback table: the rows the
backfill will change are copied aside first, so undo is a copy back. Copy that protocol.
The backfill recipe itself is in `bulk-processing.md`.

**Keep backups encrypted, and keep them off developer machines.** A dump of production
is production data. It belongs in encrypted storage under production's access controls.

> **Trap:** the pre-cutover dump written to a developer's home directory. It is
> unencrypted production data, outside every access control and retention rule the
> database had. It sits on a machine that gets synced, backed up and lost on its own
> schedule. And it is often the only backup anyone can point to.

**Run a restore drill.** A backup that has never been restored is a hypothesis.
Periodically restore into a scratch environment, run the migrations and a smoke test
against it, and record how long the whole thing took. That duration is your real
recovery time.

**Align backup retention with the deletion policy.** An account deleted from the live
database still exists in every backup until that backup expires. The windows are in
`data-retention.md`.

---

## Serverless deploys

Lambda runtime rules are in `bulk-processing.md`, "Lambda event sources". Sockets on
serverless are covered in `realtime.md`. Two deploy-level rules belong here.

**`serverless-http` in `package.json` does not prove a serverless deploy.** One backend
has `serverless-http` and `serverless-offline` as dependencies, `serverless deploy`
scripts, and code comments about "the Lambda path". It has no `serverless.yml`, no
handler, and no `serverless.yml` anywhere in its git history. Its real deploy is a
container image, run by `pm2-runtime` and applied with `kubectl`. Identify the deploy
target from what actually deploys. A serverless target has a `serverless.yml` with
functions and a handler that imports `serverless-http`. A container or VM target has a
Dockerfile, a manifest or an ecosystem file. Treat whichever one is not real as dead
config.

**Every scheduled job must exist in every deploy target's scheduler.** A backend can
have both an in-process `node-cron` registry and scheduled functions in `serverless.yml`.
Those are two job lists, and they drift apart independently.

> **The failure this prevents:** a required daily job is listed in the in-process
> registry, which the deployed functions never start, but has no scheduled function. The
> job never runs in the deployed environment. In one backend, cancelled users kept their
> paid tier partly because of this: the job had no scheduled function, and its body was
> also an empty stub.

---

## Closing checklist

- [ ] Build, typecheck (`tsc --noEmit`, not a transpile) and test all gate before deploy — none is skippable for a "quick fix"
- [ ] The rollout waits on readiness, not a static 200 (`observability.md`)
- [ ] No deploy step prints config into a job log or passes a password on a command line
- [ ] `ecosystem.config.js`, Kubernetes manifest and `serverless.yml` changes reviewed against `security.md`'s secrets coverage first — no secret value inline in any of them
- [ ] Any move away from single-instance (`instances` or pod replicas) checked against `backend-conventions.md`'s crons section and `bulk-processing.md`'s lock and pool math
- [ ] Real replica count and pm2 mode recorded per environment
- [ ] Migrations run once per release from a pipeline stage or a one-off Job, never from an HTTP route
- [ ] Migrate stage only adds new migrations — never edits one that has run anywhere (`database-conventions.md`)
- [ ] New migrations are additive-first where a rollback or rolling deploy could hit them
- [ ] Staging deploys the same build artifact and config shape prod will use, not a fresh build
- [ ] Per-environment values are runtime inputs, not inline in a file that rides branch merges; environment keys are diffed on the production merge
- [ ] Every place a flag lives is listed with the deploy path that reads it; pm2 restarts use `--update-env`
- [ ] No bucket, database cluster, database user or account quota is shared between development and production
- [ ] Non-production email, SMS and push go to an allow-list or a redirect-all
- [ ] Production data fixes require a `target` that matches the process's own `NODE_ENV`
- [ ] `NODE_ENV` defaults to production, or the process refuses to boot; every environment gate is an allow-list of open environments (`security.md`)
- [ ] `SIGTERM` runs: fail readiness → `server.close()` → `io.close()` → stop crons → workers → queues → Redis → databases, under one deadline
- [ ] pm2 `kill_timeout` and `terminationGracePeriodSeconds` are set above the drain deadline, and PID 1 forwards `SIGTERM`
- [ ] A secret rotation includes the step that makes the value live (restart with `--update-env`, rollout, redeploy), and no `provider.environment` key shadows the store
- [ ] Signing-key rotation is planned as a three-deploy `kid` overlap (`sessions-and-tokens.md`)
- [ ] A rollback path is identified before deploy, not improvised during an incident
- [ ] Automated backups or PITR verified for this environment; a snapshot taken before this migration or backfill
- [ ] Backups encrypted and off developer machines; the date of the last restore drill is known
- [ ] Deploy target confirmed from what actually deploys, and every scheduled job exists in that target's scheduler
