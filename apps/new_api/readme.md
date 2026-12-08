# MobPilot API

Express 5 + Sequelize 6 + PostgreSQL. Accounts, sessions and organizations for MobPilot SaaS,
with **one Postgres schema per organization**. Design: [docs/SaaS](../../docs/SaaS/README.md)
(decision D15 in 02-target-architecture.md §3.3). The team's backend rules are in `.claude/`.

## Requirements

- Node 22 (`.nvmrc`), PostgreSQL 16, Redis 7 (BullMQ job queues), an SMTP server; S3 only for profile pictures.
- Locally, `docker compose up -d` from the repo root starts Postgres (127.0.0.1:5433),
  Redis (127.0.0.1:6379, password `mobpilot_dev`, `noeviction` + AOF) and Mailpit (SMTP 1025,
  inbox at http://localhost:8025).

## Run it locally

```bash
docker compose up -d                 # from the repo root
cd apps/new_api
npm install
cp .env.example .env                 # then set JWT_SECRET (see the comment in the file)
npm run db:init:local                # local databases + the app role (safe to repeat)
npm run db:setup                     # migrate:all + seed:all
npm run dev                          # API on http://localhost:8787 (docs at /api-docs)
npm run dev:worker                   # second terminal: builds organization schemas
```

The website (`apps/new-website`, Next.js on http://localhost:3000) talks to this API from its own
server, never from the browser; see its README. Its email links (`PUBLIC_WEB_URL`) point to it.
Do not run the old `apps/cloud-api` at the same time: it uses port 8787 too.
The local `.env` sets Bull Board credentials; open http://localhost:8787/admin/queues to see the queues.

## Email

Every email is built by Nodemailer from a Handlebars template in `src/helpers/templates/` and sent
through the mail queue (`queueMail` in `src/helpers/sendEmail.ts`, retried on failure) over the
SMTP server in `MAIL_HOST`/`MAIL_PORT` (Mailpit locally: inbox at http://localhost:8025).

- **Test inbox (`MAIL_REDIRECT_TO`).** While it is set, every email (sign-up verification, OTP,
  password reset, invites, project and bug notices) goes to that one address instead of its
  recipient. The real recipient is kept in the subject (`[To: …]`) and in `X-Original-To` /
  `X-Original-Cc`, and CC is dropped. The API logs a warning at start-up if it is set outside
  development. Clear it to email real users. It only changes who receives the email: reaching a real
  inbox still needs a real SMTP server in `MAIL_HOST` (Mailpit keeps everything locally).
- **Project and bug notices.** `src/services/notificationEmailService.ts` has
  `sendProjectMemberAddedEmail` and `sendBugAssignedEmail` (generic template, http(s) links only).
  Nothing calls them yet: call them from the services that add a project member and assign a bug
  once those exist.

## Processes and database roles

| Process | Entry | Database role | Does |
|---|---|---|---|
| API | `src/server.ts` (PM2 `mobpilot-api`) | `DATABASE_URL` (app role) | HTTP. Data rights only: it cannot CREATE, DROP, ALTER or TRUNCATE anything, or change an audit log |
| Tenant worker | `src/workers/tenantWorker.ts` (PM2 `mobpilot-tenant-worker`) | also `MIGRATION_DATABASE_URL` (schema owner) | Consumes the `tenant-provisioning` queue: creates and migrates new organization schemas; one-minute backstop retries |
| CLI | `src/scripts/db.ts` (npm scripts below) | owner for migrations, app role for seeds | Migrations and seeds, from a terminal or the pipeline |

## Job queues (BullMQ on Redis) and Bull Board

| Queue | Job | Consumed by | Kept in Redis |
|---|---|---|---|
| `mail` | `SEND_MAIL` (3 attempts, exponential backoff from 5 s) | the API process | removed when sent; a failed one at most 1 hour (it carries verification and reset links) |
| `tenant-provisioning` | `PROVISION_TENANT` (1 attempt; the org row and the backstop retry) | the tenant worker | completed 24 h, failed 7 days (payload is an organization id only) |

- Always enqueue through `queue.addQueue(queueName, { process, data })` (src/utils/queueConfig.ts):
  it writes the `queue_logs` row first (redacted by job type), then adds the job, and never throws
  or waits more than 3 s, so a Redis outage cannot hold up a request. A job lost that way is marked
  FAILED in `queue_logs`; lost provisioning jobs are picked up by the worker's backstop.
- `queue_logs` is the durable history (Redis is not the system of record). It is marked FAILED
  only after a job's final attempt; a successful retry clears the error.
- Queue names are plain; `QUEUE_PREFIX` separates environments that share a Redis.
- Producers fail fast (finite retries); workers wait for Redis (`maxRetriesPerRequest: null`).
  Redis must run `maxmemory-policy noeviction` with AOF persistence in every environment.
- `QUEUE_MAIL_CONCURRENCY` (default 10) limits parallel SMTP sends; `QUEUE_WORKERS=off` makes a
  process add jobs only.
- **Bull Board** is at http://localhost:8787/admin/queues behind basic auth (`BULL_BOARD_USER` /
  `BULL_BOARD_PASSWORD`; at least 16 characters outside development and test). It is not served
  at all when either is empty. Mail jobs are shown as template, subject and masked recipient,
  never the links they carry.

## Organization schemas

- `public` holds shared tables: users, sessions, refresh tokens, the `organizations` registry,
  `memberships`, platform RBAC (admin panel) and the platform audit log.
- Each organization has a schema `org_<organizations.id>` (a generated column, never user input)
  with its own `SequelizeMeta`, audit log and organization RBAC (roles and permissions seeded
  from docs/SaaS/03 §4-5). New organization features add their tables here.
- Creating an organization (`POST /api/organizations/create`) only records it and queues a job;
  it answers **202** with `provisioning_status: "pending"`. The worker runs
  create schema → tenant migrations → grants → tenant seeders → `ready` (or `failed`, with a
  retry for Owners and Admins). Clients poll `GET /api/organizations/get/:uuid`.
- Tenant-scoped code gets its schema only from `resolveTenant()` (services/organizationAccessService.ts),
  which checks an active membership and answers 409 `ORGANIZATION_NOT_READY` until the schema is ready.

### Rules for organization (tenant) code

1. Tenant migrations go in `src/migrations/tenant/` (`npm run migration:generate -- --name=x`);
   public ones in `src/migrations/` (`npm run migration:generate:public -- --name=x`). A file in
   the wrong folder never runs where it is needed.
2. A tenant migration runs with `search_path` set to that one schema: create tables unqualified,
   reference public tables explicitly: `references: { model: { tableName: 'users', schema: 'public' }, key: 'id' }`.
   Public tables never reference tenant tables.
3. No Sequelize ENUM in tenant migrations (the runner refuses it; Sequelize would put the type in
   `public`). Use `STRING(n)` plus a CHECK constraint in raw SQL.
4. Every migration runs in a transaction; do not open your own (export `transaction: false` for
   statements such as `CREATE INDEX CONCURRENTLY`). Never edit a migration that has run anywhere.
5. Tenant models live in `src/models/tenant/` (loaded into `db.tenant`) and are only used through
   `tenantModel(model, schema)` or a tenant repository (`src/repositories/tenant/*`, schema first).
   Their default schema does not exist, so an unbound query fails. Avoid `belongsToMany`
   includes on tenant models (the junction model ignores the schema binding).
6. Append-only tables (audit logs) are listed in `APPEND_ONLY_TABLES` (src/utils/migrator.ts);
   the grants step removes UPDATE and DELETE on them for the app role.
7. Never call the migrator from an HTTP request.

## Commands

| Command | Does |
|---|---|
| `npm run migrate` / `migrate:undo [-- --steps=n]` | public schema |
| `npm run migrate:tenant -- --org=<uuid\|slug\|schema\|id>` / `migrate:undo:tenant -- --org=…` | one organization |
| `npm run migrate:tenants` | every ready organization; continues past failures, exits 1 if any failed |
| `npm run migrate:all` / `migrate:status` | public then tenants / applied and pending per schema |
| `npm run migration:generate[:public] -- --name=x` | new tenant / public migration file |
| `npm run seed` / `seed:tenant -- --org=…` / `seed:tenants` / `seed:all` | idempotent seeders |
| `npm run seed:verify` | every route permission is seeded; every organization matches the role matrix |
| `npm run tenant:provision -- --org=…` | (re)run provisioning for one organization now |
| `npm run db:init:local` / `db:setup` | local databases and role / migrate and seed everything |
| `npm test` | Jest + supertest against `mobpilot_api_test` (reset on every run) |
| `npm run typecheck` | `tsc --noEmit` (the SWC build does not type-check) |

Seeders: modules and permissions are upserted on their key; roles and role links that admins can
edit are only created when missing; organization roles and their matrix are kept exactly in sync.
Demo accounts are created only in development/test and only when `SEED_DEMO_PASSWORD` is set.

## Release order

1. `node build/src/scripts/db.js migrate` (public), then `node build/src/scripts/db.js migrate:tenants`.
2. Deploy and restart the API and the tenant worker.
3. Run `migrate:tenants` once more: it catches organizations created during the deploy (idempotent).

Migrations must stay additive (add the new shape, move code, remove the old shape later).

## Production settings

- `NODE_ENV` unset means production. Start-up refuses a weak or example `JWT_SECRET`,
  `COOKIE_SECURE=false`, a missing `MAIL_HOST` or an empty `ALLOWED_ORIGINS`.
- Database TLS verifies the server certificate; set `DATABASE_CA_CERT` for a provider CA.
- `/api-docs` is served outside development/test only when `DOCS_USER` and `DOCS_PASSWORD` are set.
- Rate limits are kept in memory: run one API process, or move them to Redis first. They are per
  client IP: set `TRUSTED_PROXIES` to the addresses of the proxies and of the website's server
  (apps/new-website forwards each visitor's IP), never to a range clients can reach directly.
  It wins over `TRUST_PROXY_HOPS`.
- Session clients: `web` keeps the refresh token in the `mp_rt` cookie (Path=/api/auth, allowed
  Origin required); `desktop` and `web_bff` (the website's server, holding the session for the
  browser) send it in the body with `client`. A session's client is fixed for its life.
- Redis: `noeviction` + AOF, a password, and no public network access. `REDIS_URL` may use `rediss://` for TLS.
- `DB_POOL_MAX` × processes × replicas must stay below Postgres `max_connections`.
