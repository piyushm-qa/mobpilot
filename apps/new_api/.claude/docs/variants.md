# Variants — detect before you write

These backends descend from one in-house template and **have diverged a lot**. The
folder skeleton is shared; many of the details are not.

This file is the scoping anchor. It lists every axis on which the repos differ, how to
**detect** which variant you are in, and what that choice implies. Read it before
applying anything from `backend-conventions.md` or `database-conventions.md`.

**The rule: never assume an axis. Detect it, or open a sibling file and copy that.**

**The detection commands below are authoritative.** Nothing here records which repo is
which, by design — run the check in the repo you are actually in.

---

> **Scope warning.** This file was written against **four core backends**. At least two
> more exist: a fifth Sequelize service, and a sixth that is **MongoDB/Mongoose and
> serverless** (`serverless.yml`, `src/lambdaHandlers/`).
>
> The sixth shares this family's folder layout — `controllers/`, `services/`,
> `repositories/`, `helpers/generalResponse.ts`, Joi, Handlebars templates — but has **no
> Sequelize at all**. `database-conventions.md` does not apply there, and the Sequelize
> skills must not be used on it.
>
> Both are the least covered by these documents — read their code directly before relying
> on anything here.

## Quick detection

Run from the repo root. One pass, answers most axes:

```bash
# engine, express major, queue, orm extras
grep -oE '"(express|pg|mysql2|mongoose|bullmq|amqplib|ioredis|socket\.io|firebase-admin)": *"[^"]*"' package.json

# rbac present?
ls src/middlewares/ | grep -iE 'permission|role'

# i18n present?
ls -d src/helpers/i18n 2>/dev/null || echo "no i18n"

# folder spellings
ls -d src/swagger* src/socket* 2>/dev/null; ls -d src/helpers/validationSchema* 2>/dev/null

# primary key style (sample the models)
grep -rl 'DataTypes.UUID' src/models | wc -l; grep -rl 'DataTypes.BIGINT' src/models | wc -l

# status column style
grep -rl 'DataTypes.ENUM' src/models | wc -l

# multi-tenant?
ls -d src/migrations/tenant 2>/dev/null || echo "single schema"
```

---

## The axes

### Database engine

**Detect:** `grep dialect src/utils/sequelizeConfig.js`. **Do not infer the engine from
`package.json`** — one repo ships `mysql2` as an unused dependency while running
PostgreSQL. `mongoose` in `package.json` does indicate a real second store.

| Variant | Implications |
| --- | --- |
| PostgreSQL | `JSONB`, `GENERATED ALWAYS ... STORED`, partial indexes, `Sequelize.literal('now()')` all available. **This is every Sequelize repo in the family today.** |
| MySQL | Not currently used by any repo, despite one carrying the driver. If introduced: no `JSONB`, no generated-column idiom, no partial indexes, and `CURRENT_TIMESTAMP` rather than `now()` |
| + MongoDB | A second store for editorial/CMS content in `src/mongoModels/`. Mongoose models follow **none** of the Sequelize conventions |

One repo is **schema-per-tenant** PostgreSQL — see Multi-tenancy below.

### Express major version

**Detect:** `grep '"express"' package.json`. One repo does not declare it at all and
resolves 5.x by hoisting — check `node_modules/express/package.json` if absent.

Express 5 changes one thing that matters: **`req.query` is a getter that re-parses on
every access.** Plain assignment silently does nothing, so every Joi `.default()`,
`.trim()` and coercion on a query schema is discarded. The
`Object.defineProperty` form in `backend-conventions.md` is correct on both 4 and 5 —
use it regardless.

### Validation write-back

**Detect:** `grep -nE 'defineProperty|stripUnknown' src/middlewares/validations.ts`. On no
hit, open the file and check whether the result of `validateAsync` is used at all.

| Variant | Implications |
| --- | --- |
| Writes back, `stripUnknown: true` | The middleware in `backend-conventions.md`. Defaults, `.trim()` and coercion reach the controller |
| Discards the result | One repo awaits `validateAsync` with Joi's default options and ignores the return value. **Every `.default()`, `.trim()` and coercion is lost**, so controllers hand-parse. Unknown keys get a 400 unless the schema opts in with `.unknown(true)` |

That repo is on Express 4, so this is not the getter problem above — the value is never
assigned at all. Do not rely on a schema default there. The rule is in `security.md`,
"Input validation".

### Queue system

**Detect:** `bullmq` vs `amqplib` vs `@aws-sdk/client-sqs` in `package.json`. For SQS, tell
the consumers apart: `grep -rl ReceiveMessageCommand src` (an in-process poller) vs
`grep -nE 'sqs:|functionResponseType' serverless.yml` (a Lambda event source).

| Variant | Notes |
| --- | --- |
| BullMQ + Redis | `queues/` and `workers/` folders, bull-board dashboard, `concurrency`, `attempts` + backoff |
| RabbitMQ (`amqplib`) | `prefetch` instead of `concurrency`, a retry header instead of `attempts` |
| RabbitMQ + SQS | Both, for different flows. Know which one a given flow uses before adding to it |
| SQS only, in-process poller | A long-poll loop inside an always-on process (pm2 or k8s), no Redis. Rules: `bulk-processing.md`, "SQS consumers" |
| SQS → Lambda | No poller code: `sqs` events in `serverless.yml` invoke handlers. Rules: `bulk-processing.md`, "Lambda event sources" |
| None | One repo has no queue at all. Do not write enqueue code there |

A `serverless-http` dependency alone does not mean a Lambda deploy. Confirm a `serverless.yml`
and a handler before using the SQS → Lambda row (`deployment.md`, "Serverless deploys").

The retry header name **differs between the two RabbitMQ repos** — one uses `x-retry`,
the other `x-retry-count`. Read the repo's own config; do not assume.

Whatever the backend, **enqueue through the facade** (`utils/queueConfig.ts`), not the
raw queue object — see `backend-conventions.md`.

### Redis

**Detect:** `ioredis` in `package.json`, or `src/utils/redis.ts`.

Several repos have **no Redis at all** — `utils/redis` does not exist there, so there is no BullMQ,
no bull-board and no Redis-backed rate limiting. Do not import it there.

### RBAC

**Detect:** `ls src/middlewares/ | grep -i permission`.

| Variant | What to write |
| --- | --- |
| Module + permission | `checkPermissions(moduleKey, [actions])` per route, on top of an audience gate. Permission key is `` `${moduleKey}.${action}` `` |
| Two-tier | As above, plus a separate **platform**-level role/permission/module set for cross-tenant staff |
| **None** | There is no `permission.ts` to import. Access control is one middleware per audience (`auth`, `adminAuth`, `chatAuth`, ...). **Do not write permission checks**. Some admin routes add a coarse `requireRole(...roles)` tier; use it where a route needs a role |

### Auth token model

**Detect:**

```bash
grep -rl 'passport.authenticate' src/          # none: verification is hand-rolled
ls src/models | grep -iE 'refresh|session'     # one token table, or one per audience
grep -rlE 'family_?[iI]d|prev[_A-Z][a-zA-Z_]*[hH]ash' src/models   # family id, or a previous-hash column
grep -rn 'jwt.sign(' src/                 # every call, per audience, must pass expiresIn
```

| Trait | Variants seen |
| --- | --- |
| Verification | `passport.authenticate` (the reference repo adds `AUTH_FAILURE` codes, `backend-conventions.md`) — or a hand-rolled `jwt.verify` that buckets tokens by a `scope` claim (member, guest, partner), with a separate admin verify plus `requireRole`, and no failure codes |
| Refresh storage | None (a single access JWT), or one table or collection for every audience, or one table per audience (member, partner) |
| Rotation lineage | A family id per sign-in, or the current and previous hash on one session row, or neither |

In the hand-rolled variant a wrong-scope token gets 403 on strict routes and is treated as
anonymous on optional ones. Passport may still be initialised there but never called; do
not wire that strategy up, because it checks only `deleted_at`, not suspension. What each
shape must do on logout, block and reset is in `sessions-and-tokens.md`. Proving each
audience's access token still expires: `sessions-and-tokens.md`, "Proving the access token
still expires".

### i18n

**Detect:** `ls -d src/helpers/i18n`.

Only one repo has it. Where present, `message` arguments to `generalResponse` are
**translation keys** (`"auth.session_expired"`) resolved at send time; a literal string
passes through untranslated, so both work. Everywhere else, pass literal English.

### Primary keys

**Detect:** count `DataTypes.UUID` vs `DataTypes.BIGINT` across `src/models/`.

| Variant | Shape |
| --- | --- |
| BIGINT autoincrement | `{ type: DataTypes.BIGINT, autoIncrement: true, primaryKey: true }` |
| UUID | `{ type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true }` |

**One repo is UUID in 73 of its 74 models.** Getting this wrong makes every foreign key
in your new table the wrong type.

Repos that use BIGINT internally still expose a separate `uuid` column on anything
named in a URL — the APIs return uuids, never numeric ids.

### Status columns

**Detect:** `grep -rl 'DataTypes.ENUM' src/models | wc -l`.

| Variant | Shape |
| --- | --- |
| `STRING` + CHECK constraint | `STRING(20)` in the model, an exported `as const` array of allowed values, and a raw-SQL CHECK in a migration |
| `DataTypes.ENUM` | Declared inline in the model and migration |

The first is cheaper to widen (drop and re-add a constraint vs a locking type
alteration on Postgres); the second is what one repo uses throughout, in roughly half
its models. **Follow the repo.**

### Soft delete

**Detect:** `grep -l deletedAt src/models/* | xargs grep -L 'paranoid: *true'` — the models that map
`deletedAt` without `paranoid: true` — plus `grep -l deleted_at src/models/* | xargs grep -L deletedAt`
for a `deleted_at` column with no mapping at all.

| Variant | Implications |
| --- | --- |
| `deletedAt` + `paranoid: true` | Sequelize filters deleted rows and `destroy()` soft-deletes |
| `deletedAt` without `paranoid` | Not filtered, and `destroy()` hard-deletes. Filter by hand as the siblings do (`database-conventions.md`, Soft delete) |

Both shapes occur inside one repo — it has ten paranoid models and five that are not — so
check the model you query, not the repo. The rule is in `database-conventions.md`.

### Repository layer

**Detect:** `ls src/repositories | head` — look at filename style — then open one.

This is the axis that varies most:

| Trait | Variants seen |
| --- | --- |
| Filename | `<Model>Repository.ts` — or camelCase plural with **no suffix** |
| Coverage | 1:1 with models — or roughly half the models have one |
| Function count | 8 — or 5, or a subset missing `bulkCreate` and `count` |
| Delete verb | `destroyX` — or `deleteX` |
| Name number | Singular (`findAllOrder`) — or plural (`findAllOrders`) |
| Import | `import { db } from "../models"` — or `const { db } = require('../models')` |

The eight-function template in `database-conventions.md` describes **one** repo.
Everywhere else, **open a sibling repository file and copy it exactly.**

### Model filenames

**Detect:** `ls src/models | head -20`.

Singular PascalCase (`MemberProfile.ts`) in most; **camelCase, mostly plural**
(`loanRepayments.ts`) in one. Each convention has at least one exception file in its own
repo, so go by the majority you see.

### Folder spellings

**Detect:** `ls -d src/swagger* src/socket*; ls -d src/helpers/validationSchema*`.

| Concept | Seen as |
| --- | --- |
| Swagger | `swagger/` or `swaggers/` |
| Joi schemas | `helpers/validationSchema/` or `helpers/validationSchemas/` |
| Sockets | `socketIO/` or `sockets/` — or absent |
| Rate limiter | `middlewares/rateLimit.ts` or `rateLimiter.ts` — or absent |

Match what is on disk. **Never create the other spelling** — you will get two folders
that both half-work.

### Multi-tenancy

**Detect:** `ls -d src/migrations/tenant`.

One repo is **schema-per-tenant** PostgreSQL. It has two migration sets run by different
commands (`migrate` vs `migrate:tenant` / `migrate:tenants`), a tenant-resolution module
(`utils/tenantContext.ts`), provisioning scripts, and a **migration generator**
(`src/scripts/generateMigration.ts`) that you should use rather than hand-writing files.

**A migration placed in the wrong folder never executes where it is needed.**

### API versioning

**Detect:** `grep -rnE "app\.use\(['\"]/api" src/` for the mount prefix, and
`grep -rnE "/v[0-9]+/" src/routes/` for a per-endpoint version segment.

What each result means, and the survey: `api-versioning.md`, "What the surveyed backends do".
Do not extend a per-endpoint `v1`.

### Push and realtime

**Detect:** `firebase-admin` and `socket.io` in `package.json`.

One repo has **neither** — no push, no sockets. Do not write notification code there
expecting infrastructure that is not present.

Where push exists, the device table shape differs: one table keyed by user, or separate
per-audience device tables. Check `src/models/` before querying.

### Native mobile clients

**Detect:** `grep -rlE "os-platform|device-brand" src/` for a device-header contract, then
`grep -rnE "/devices|force-update" src/routes/`. The header grep decides. A `/devices` hit
alone does not mean native clients.

| Variant | Implications |
| --- | --- |
| Web and extension clients only | No device-header contract and no update check. A `/devices` route there, if any, manages device trust or approval, not native registration. Where a client-version header is read, it feeds analytics or version-conditional response shapes, never an update gate |
| Native apps | Device identity is read by one helper, body fields first and then hyphenated headers (`device-id`, `device-token` / `fcm-token`, `device-type`, `device-brand`, `device-model`, `os-name`, `os-platform`; underscore spellings too), only on session-issuing calls (sign-in, OTP verify, OAuth, guest, refresh), logout, `POST /devices` and the update check. No middleware reads them per request. Explicit `POST` / `DELETE /devices` per audience (member and partner), and a public force-update check (app, platform, version, build → update type) |

Those header names are not the canonical set in `multi-client.md`. Read the repo's helper
before adding a header; the target contract is in `multi-client.md`.

### Maintenance and force update

**Detect:** `grep -rliE "maintenance|force.?update" src/ --exclude-dir=seeders`. Do not skip
admin route files: one repo mounts its public update check under the admin prefix.

| Variant | Implications |
| --- | --- |
| Neither | The common case. There is nothing to extend; build from `force-update.md` and `maintenance-mode.md` |
| Maintenance gate, no update check | One serverless repo. The flag is a DB row behind a short per-container cache, and a middleware answers 503 in the envelope. The payment webhook is mounted before it and admin routes are skipped, so the panel can switch it off |
| Update check, maintenance inside it | The native-app repo. A release table per app × platform, and a public check that reports maintenance as update type 3. **Advisory only** — no middleware rejects an old build, and with maintenance on every route stays open |

### Tests

**Detect:** `jest` in devDependencies; `src/__tests__/` or `tests/`.

One repo has **no jest setup at all** — no dependency, no config, no test folder. Do not
add a test file there expecting a runner.

---

## Genuinely universal — verified in every repo

Safe to state as absolute rules:

- **Response envelope.** `helpers/generalResponse.ts` is the only way a response leaves
  the app. Shape is `{ meta: { message, success, status }, data }`.
  **Not absolute:** several responses that never reach a controller, and at least one login
  controller, bypass it (list: `api-limits-and-errors.md`). One later-audited backend has
  the helper but never calls it — its controllers write `{ success, message, data }` — and
  another mixes that shape into two controllers.
- **Model style.** `module.exports = (sequelize) => { sequelize.define(...) }` is the
  dominant form — zero `class extends Model` across the four core repos (243 model files).
  **Not universal:** a fifth Sequelize repo uses `class X extends Model` with
  `declare id: bigint` in 7 of its models. Check the sibling file; do not assume.
- **Model registration is automatic.** Every `models/index.ts` reads its own directory
  with `fs.readdirSync`, assigns `db[model.modelName] = model`, then calls
  `.associate(db)`. Dropping the file in **is** the registration — there is no
  registration step to write, and you should not edit `models/index.ts`.
- **`underscored: true` is never used.** Columns are written snake_case explicitly.
- **Migrations are plain JavaScript**, not TypeScript.
- **`queryInterface.addConstraint({ type: 'check' })` appears in zero migrations
  anywhere.** CHECK constraints are raw SQL.
- **Folder skeleton** — `controllers/ services/ repositories/ models/ migrations/
  seeders/ routes/ middlewares/ helpers/ helpers/templates/ crons/ types/ utils/`.
- **Joi**, applied as validation middleware. Whether that middleware writes the value back
  is not universal — see Validation write-back.
- **Handlebars `.hbs` email templates** in `helpers/templates/`.

---

## Confidence

Claims here were verified against the four **core** repos by adversarial review. Counts
and absolutes that held across those four have already been proven false once a fifth and
sixth backend entered scope.

The axes added later — Validation write-back, Auth token model, Soft delete, API
versioning, Native mobile clients, Maintenance and force update — plus the SQS and None
rows under Queue system, the `requireRole` note under RBAC and the envelope qualification
above, come from an audit of six backends. That set includes at least one core
repo but **not the reference repo**, so a row describing the reference repo is taken from
`backend-conventions.md`, not re-verified, and "one repo" there counts across those six.
The same audit found a second MongoDB/Mongoose serverless backend, so the scope warning's
"sixth" is one of at least two.

**Verify before relying on a count or an absolute.** Every detection command in this file
exists so you never have to trust the prose.

Code snippets in the sibling documents are drawn from the most evolved repo unless
labelled otherwise, and are marked where abridged.

**Where a document and a repo disagree, the repo is right.** Say so rather than
following the doc.
