---
name: nodejs-backend-developer
description: Add or change endpoints, modules, controllers, services, repositories, RBAC checks, queues, crons, email, push notifications or sockets in the in-house Express + TypeScript + **Sequelize** backends. Use in a repo that has src/controllers, src/services, src/repositories AND Sequelize in package.json. Do NOT use for the MongoDB/Mongoose service — it shares the folder layout but none of the data-layer conventions.
---

# Node.js backend developer

These backends descend from one in-house template and have since **diverged a lot**.
Getting the shared parts right and detecting the varying parts is the whole job.

## Do this first

0. **Read `references/development-process.md`** — the mandatory workflow: orient, scope,
   feasibility, R&D, implement, verify, security review, document. It is not advisory.
1. **Open the repo.** Its `package.json`, `src/` layout and a sibling of whatever you are
   about to write. There is no per-repo cheat sheet — these documents describe patterns,
   the repo is the authority on its own specifics.
2. **Read `references/variants.md`.** It lists every axis these repos differ on and how
   to detect which variant you are in. Do not skip it — several patterns that look
   universal hold in only one repo.
3. **Open a sibling file** of whatever you are about to create and copy its shape. That
   beats any general rule here.

These documents are not copied into the backends — the repos are read-only source material.

## Never assume these — detect them

| Axis | How to check |
| --- | --- |
| Primary key type | `grep -rl 'DataTypes.UUID' src/models \| wc -l` — one repo is UUID throughout |
| Status columns | `grep -rl 'DataTypes.ENUM' src/models \| wc -l` — `STRING`+CHECK in some, `ENUM` in another |
| Repository shape | `ls src/repositories \| head` then open one — filename, function count and verbs all vary |
| RBAC | `ls src/middlewares \| grep -i permission` — **one repo has none** |
| Queue system | `grep -E '"(bullmq\|amqplib)"' package.json` |
| Express major | `grep '"express"' package.json` — affects the `req.query` quirk |
| Push / sockets | `grep -E '"(firebase-admin\|socket.io)"' package.json` — **one repo has neither** |
| Folder spelling | `ls -d src/swagger* src/socket*` — `swagger/` vs `swaggers/`, `socketIO/` vs `sockets/` |

## Non-negotiables

- Every response leaves through
  `generalResponse(res, data, message, "success" | "error", status)`. Never `res.json`.
  Envelope is `{ meta: { message, success, status }, data }`. Errors should also carry a
  stable `meta.code`. Today's `fail()` drops `createError`'s `code`; see
  `references/api-limits-and-errors.md`.
- Every input goes through `validationMiddleware(Schema, "body" | "query" | "params")`.
- **No `catchAsync`, and no global middleware for controller errors.** Every controller
  wraps its own body in `try/catch` and exits through `fail(res, error)`. The one
  app-level exception is a single 4-argument error handler registered last, for errors
  that never reach a controller (bad body, rejected CORS origin, `next(err)`); see
  `references/api-limits-and-errors.md`.
- Services never touch `res`; they throw `{ message, statusCode?, data? }`.
- Models: `module.exports = (sequelize) => { sequelize.define(...) }` in the core repos —
  but one Sequelize repo uses `class extends Model` in 7 models, and one service is
  Mongoose entirely. **Open the sibling model first.**
- **Enqueue through the facade**: `queue.addQueue(name, { process, data })`.
  Calling `getQueue(name).add(...)` directly bypasses the `queue_logs` audit row.
- **Throw via `createError(message, code?, statusCode?, data?)`** from `helpers/common.ts`.
  The `data` block reaches the client — never put anything sensitive in it.
- **Ownership is checked in the service, not the middleware.** An id from the URL loaded
  without scoping to `req.user` is the most common security hole in these repos. Return
  **404 on an end-user route**, so the response does not confirm the row exists. On an
  admin/staff route where the caller may legitimately know it exists, **403 is correct**.
- **Never weaken a security control to make something work.** Raise the conflict.

## Adding an endpoint

Joi schema → repository function (only if a new query shape is needed) → service →
controller → route wiring → mount in `routes/index.ts` → swagger yaml → permission and
seeder rows if you added a `checkPermissions` module or action.

## Adding a module

Migration → model → repository → Joi schema → service → controller → route → mount →
swagger → permissions. For the first four use the **`sequelize-db-generator`** skill.

## References

| File | When |
| --- | --- |
| `references/development-process.md` | **First, always** — the mandatory workflow |
| `references/variants.md` | **Second** — the axes and how to detect them |
| `references/security.md` | **Every change** — the checklist is Phase 7 and is not optional |
| `references/design-patterns.md` | Before inventing structure — reach for an existing pattern |
| `references/backend-conventions.md` | Layering, routing, auth, RBAC, queues, email, push (FCM), crons, swagger, CORS |
| `references/database-conventions.md` | Anything touching models, migrations, repositories or seeders |
| `references/databases.md` | **Which store this belongs in** — Postgres, Mongo, Redis, Firebase scope |
| `references/realtime.md` | Sockets, presence, rooms, and the single-instance limit |
| `references/payments.md` | **Anything touching money** — provider abstraction, webhooks, idempotency |
| `references/mcp-servers.md` | Which MCP servers to connect, and which are deprecated |
| `references/senior-developer-role.md` | How to behave: feasibility, R&D, propose-don't-rewrite |
| `references/payment-integration-role.md` | Adding or changing a payment provider |
| `references/realtime-role.md` | Building or debugging a live-update feature |
| `references/multi-client.md` | One backend serving web, native apps, an extension and admin — client headers, platform enum, per-surface sessions, old builds in the field |
| `references/force-update.md` | Minimum supported app version — release table, public check endpoint, server-side gate |
| `references/maintenance-mode.md` | Maintenance flag and exempt routes, kill switches, staged feature flags, config caches |
| `references/sso.md` | Google, Apple or Microsoft sign-in, or OAuth from an extension |
| `references/sessions-and-tokens.md` | **Any account event** — login, logout, block, password change or reset — and what it does to tokens |
| `references/otp.md` | OTP and password-reset tokens — storage, purpose scoping, attempts, the reset exchange |
| `references/push-and-sessions.md` | Registering or sending push — tie each device to its session, revoke on logout, FCM errors |
| `references/storage-and-uploads.md` | Accepting, storing (S3) or serving a file |
| `references/bulk-processing.md` | Bulk email or push, chunked jobs, SQS consumers, exports, backfills, cron locks, CPU-heavy work |
| `references/data-retention.md` | A table that grows forever — its purge window and mechanism — and the account-deletion cascade |
| `references/api-limits-and-errors.md` | Body limits, timeouts, pagination, `Idempotency-Key`, the error codes and statuses clients rely on |
| `references/external-apis.md` | Calling a per-call-billed API (maps, LLM, SMS, moderation) or fetching a user-supplied URL |
