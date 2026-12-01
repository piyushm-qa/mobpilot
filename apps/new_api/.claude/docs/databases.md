# Databases and data stores

What is actually in use, what each store is *for*, and what it would mean to introduce
one that is not here yet.

**Detect the engine from `src/utils/sequelizeConfig.js` (`dialect`), never from
`package.json`** — one repo ships a driver it does not use, and that mistake already put
wrong guidance into these documents once.

---

## The landscape

| Store | Where | What it holds |
| --- | --- | --- |
| **PostgreSQL** | every Sequelize repo | the transactional system of record |
| **MongoDB** | two repos | editorial/CMS content in one; the entire store in the other |
| **Redis** | two repos | BullMQ queues; in one of the two, also rate-limit counters and health checks. **Nothing else** |
| **Firebase** | four repos | **FCM push messaging only** |
| MySQL | driver present in one repo, **unused** | — |
| SQLite | not used anywhere | — |

---

## PostgreSQL — the default

Every Sequelize repo runs `dialect: 'postgres'`. Assume Postgres, but confirm.

Because it is Postgres everywhere, these are all available and in use:

- **`JSONB`** for structured blobs
- **`GENERATED ALWAYS ... STORED`** columns for normalised search values — readable,
  never writable; an INSERT naming one is rejected
- **Partial indexes** (`... WHERE push_token IS NOT NULL AND is_active`)
- **`Sequelize.literal('now()')`** as the timestamp default — the dominant form
- **CHECK constraints**, added as raw SQL in a dedicated migration
- **Triggers and SQL functions**, including a generic status-transition enforcer
- **`SELECT ... FOR UPDATE`** row locks, which is how balance mutations must be guarded

Conventions for models, migrations, repositories and seeders live in
`database-conventions.md`.

### Connection handling

Sequelize is initialised once per process from `sequelizeConfig.js`, keyed by
`NODE_ENV`, usually via `use_env_variable: 'DATABASE_URL'`. `connectDB()` authenticates
with retry; `closeConnectionDB()` is called last on shutdown, after workers and Redis.

**Pool sizing matters more than it looks.** Workers and web traffic share the pool. If a
queue worker runs at high concurrency in the same process, it can starve request
handling — that is why worker concurrency is env-driven and why a separate worker
deployment exists as an option.

Two repos set `max: 100` per process, which alone uses up stock Postgres's default
`max_connections`; size it with the two budgets in `bulk-processing.md`, 'Worker-only
deployments and pool maths'.

**Database TLS must verify the server certificate.** Pass the provider's CA bundle (for
RDS, the RDS CA bundle) as `ca` in `dialectOptions.ssl`. `rejectUnauthorized: false`
switches that check off: the link is still encrypted, but to whichever server answers.
Never ship it.

---

## MongoDB

Two repos use it, for **different reasons**, and conflating them is a mistake:

**Alongside Postgres** — a document store for editorial content: articles, FAQs,
landing-page content, testimonials. It holds things an editor authors, with no foreign
keys into the transactional schema. Anything relational or transactional stays in
Postgres.

Not everything in that store is editor-authored, though: the same repo also keeps
submissions from a public form there, with names and contact details. That is personal
data.

**As the entire store** — one service is Mongoose-only, with no Sequelize at all. It
shares this family's folder layout (`controllers/`, `services/`, `repositories/`,
`helpers/generalResponse.ts`) which makes it look like the others, but **none of
`database-conventions.md` applies to it** and the Sequelize skills must not be used there.

### Choosing a store when both exist

| Put it in Postgres | Put it in Mongo |
| --- | --- |
| anything with a foreign key | editor-authored content |
| anything a transaction must cover | documents with a shifting shape |
| money, balances, ledgers | page/section content |
| anything reported on relationally | content with no relational queries |

Migrating a table into Mongo later is a script plus a cutover; migrating documents back
into a relational schema is far worse. **When unsure, Postgres.**

### Mongoose notes

Unique constraints are declared on the schema and enforced by an index — which means
they are only enforced **once the index exists**. `unique: true` on a field of an
existing collection does nothing until the index builds; check it rather than assuming.

`sparse: true` is what you want for an optional external id, so multiple documents may
have it absent while non-null values stay unique.

There are no cross-document transactions in the pattern used here, so idempotency has to
come from unique indexes and completion flags rather than from a rollback.

---

## Redis

Present in two repos. **Its scope is narrow, and worth knowing precisely:**

- **BullMQ** — queues, workers, job state
- **Rate limiting** — shared counters, so limits hold across processes
- **Health checks**

**Which of these a repo uses varies — check before relying on it.** At the time of writing,
one of the two Redis repos uses it for BullMQ only: its rate limiters use the in-memory
store, so counters are per process (contrary to `security.md`, 'Rate limiting'), and its
health route is a static 200 that never probes Redis.

**It is not used as a cache, and not as a pub/sub bus.** There is no cache-aside layer,
no `@socket.io/redis-adapter`, no session store.

Consequences you should not discover the hard way:

- A health endpoint mounted behind a Redis-backed rate limiter returns 500 when Redis is
  down instead of reporting `redis: down`. That is why the health route is mounted
  **before** the limiter chain.
- Queue names must not contain `:` — BullMQ uses it as a key separator. Environment
  separation is the `prefix` option, not a prefixed name.
- Redis is **not the system of record**. BullMQ retains completed and failed jobs only as
  configured; the durable history is a `queue_logs` table.
- Two repos have **no Redis at all** — no BullMQ, no shared rate limiting. Do not import
  a Redis helper there; it does not exist.

**A Redis that backs BullMQ runs `maxmemory-policy noeviction`**, and persistence (AOF)
where job ids and state must survive a restart. Without persistence the job-id counter
restarts at 1 (`bulk-processing.md`). Readiness PINGs it where requests await an enqueue
(`observability.md`, 'Startup gating'). Neither setting is visible in the repos; verify
per environment.

If you introduce caching, decide the invalidation rule *first*, and write it down. A
cache with no documented invalidation is a stale-data incident waiting to happen.

In-process caches follow the same rule: clearing on write reaches only the process that
handled it, so with more than one process the TTL is the staleness window; see
`maintenance-mode.md`, 'Config caches that claim "takes effect immediately"'.

---

## Firebase

`firebase-admin` is installed in four repos and is used for **Cloud Messaging (FCM)
only**.

Verified absent: **no Firestore**, **no Realtime Database**, **no Firebase Auth**. There
is no `admin.firestore()`, no `admin.database()`, no `admin.auth()` anywhere.

So Firebase here is a *push transport*, not a datastore. Details of message building,
device selection and delivery recording are in `backend-conventions.md`.

The SDK should be initialised **lazily**, once, guarded by a configuration check — because at
module load it would otherwise run in every process that merely imports the file,
including migrations and seeders, which have no business holding credentials.

**Not every repo does this.** At the time of writing one repo initialises it eagerly at
module load with no guard. The credential call throws when the Firebase settings are
missing, and the queue workers import the push service, so the API process fails at boot
in any environment without them. Do not copy that form.

### If you are asked to add Firestore or Realtime Database

Treat it as an R&D decision (Phase 4), not an implementation detail. It means a second
system of record with no foreign keys into the primary one, its own security-rules model,
and its own consistency guarantees. Specifically:

- **Realtime Database / Firestore rules are the authorisation layer** for direct client
  access. If clients connect directly, your Express RBAC no longer protects that data —
  the rules do, and they must be written and reviewed as security code.
- Billing is per read/write/listener. A naive listener on a large collection is an
  expensive mistake that does not show up until the invoice.
- Offline behaviour and eventual consistency will surface in the client as data that is
  briefly wrong. Decide whether that is acceptable per feature.

If the requirement is really "the client needs live updates", read `realtime.md` first —
the socket infrastructure already exists and may be the smaller change.

---

## MySQL and SQLite

**Neither is in use.** One repo carries `mysql2` as an unused dependency while running
Postgres; nothing imports it.

If MySQL is ever introduced, the Postgres-specific parts above stop applying: no `JSONB`,
no `GENERATED ALWAYS ... STORED`, no partial indexes, `CURRENT_TIMESTAMP` rather than
`now()`, and different `DECIMAL` edge behaviour. That would make the engine a real
per-repo axis rather than a constant, and `variants.md` would need updating.

SQLite is reasonable for a local test database, but nothing here is set up for it, and
Postgres-specific SQL in migrations means a SQLite test database would not survive the
migration run. Do not reach for it as a testing shortcut without solving that first.

---

## Rules that hold across every store

- **Money is never a float.** `DECIMAL` in Postgres, integer minor units at a provider
  boundary. Read as string; do not `Number()` it and add.
- **Every external id gets a unique constraint.** A provider reference stored without one
  permits duplicate rows on a retry — that has already happened here.
- **Guard concurrent mutation.** `SELECT ... FOR UPDATE`, or an optimistic-lock version
  column. A read-then-write on a balance is a lost update.
- **Secrets never appear in SQL text.** Interpolating a key into `literal()` puts it in
  every query log and error string, which defeats the encryption it implements.
- **The migration is the schema of record**, not the model file. They are the same
  definition written twice and they drift.
