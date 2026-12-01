# Workflow 10: Phase-wise implementation design

| | |
|---|---|
| Version | 0.1 (draft) |
| Date | 30 Nov 2026 |
| Status | Proposed. This is the build guide the team follows from today |
| Related | [Scope of work](../01-scope-of-work.md), [Target architecture](../02-target-architecture.md), [Data model and permissions](../03-data-model-and-permissions.md), [Delivery plan](../04-delivery-plan.md), [Security](../05-security-and-compliance.md), [QA plan](../06-qa-and-test-plan.md), [System flow](00-system-flow.md), workflows [01](01-signup-organization-trial.md) to [09](09-release-and-deployment.md) |

## 1. Purpose

The other documents say **what** the SaaS platform does. This one says **how we build it, in which order, and where the code goes**, phase by phase, so the team can start today and always know the next step.

For each phase it gives:
- the goal and what is demoed at the end;
- the build steps in order, each with the code location and a "done when" check;
- the changes to existing code;
- the new database migrations, API routes, feature flags and tests;
- the exit gate that must pass before the next phase starts.

Task ids (`S0-01`, `S1-05` …) match [04-delivery-plan.md](../04-delivery-plan.md). Acceptance ids (`WF01-AC-01` …) match the workflow files.

## 2. Starting point (checked 27 Nov 2026)

| Area | Today | Code |
|---|---|---|
| Storage | JSON file per entity, atomic writes, in-process locks. SQLite designed, not built (Roadmap 1.2 not started) | `packages/store/src/store.ts`, `json-file.ts` |
| Ids | `prefix_<base36 time>_<4 random bytes>` | `packages/store/src/ids.ts` |
| Local API | Fastify on `127.0.0.1:8686`, one token per launch, also accepted as `?token=` | `packages/http-api/src/server.ts`, `context.ts`, `security/` |
| Users | None. Actors stored as the string `user` | `packages/shared/src/index.ts` |
| AI | Claude Code CLI started with the user's own login; inherits the full environment | `packages/ai-orchestrator/src/process.ts`, `config.ts`, `session.ts` |
| Integrations | Jira and ClickUp with per-machine tokens in `safeStorage` | `packages/integrations/src/index.ts` |
| Packaging | electron-builder, Windows and Linux, no signing certificate, no auto-update | `apps/desktop/electron-builder.yml` |
| Tests and CI | Vitest, 61 test files, one Electron smoke script, no CI | `vitest.config.ts`, `apps/desktop/e2e/smoke.mjs` |
| Website | Static V2 landing page, live on Vercel | `apps/website/index.html` |

## 3. Implementation strategy

1. **Foundation first.** Sync on top of JSON files is not safe. S0 (SQLite, principals, audit log) comes before any sync code.
2. **Cloud behind a switch.** Every SaaS feature in the desktop app sits behind a `cloud` feature flag. With the flag off, the app works exactly as today (local-only). `main` therefore stays releasable throughout the project.
3. **Vertical slices.** Each phase ends with a working end-to-end demo, not a set of half-finished layers.
4. **Isolation tests before features.** The cross-organization test harness is built in S1 before most routes exist. Every new route must add itself to it.
5. **One set of contracts.** Request, response and sync payload schemas live in one package used by the desktop app, the cloud API and the portal.
6. **Spikes before big bets.** Each risky assumption gets a short, time-boxed spike (2 to 3 days) before the phase that depends on it.

```mermaid
flowchart LR
  S0["S0 Foundation<br/>SQLite, principals, audit, CI"] --> S1["S1 Cloud foundation<br/>accounts, orgs, roles, desktop sign-in"]
  S1 --> S2["S2 Sync + portal<br/>shared projects, client sharing"]
  S2 --> S3["S3 Launch readiness<br/>billing, AI gateway, admin, website, security"]
  S3 --> S4["S4 Private beta<br/>3-5 pilot organizations"]
  S4 --> S5["S5 Public launch"]
  SP["Spikes: identity, PKCE, RLS,<br/>AI gateway with Claude Code"] -.-> S1
  SP -.-> S3
```

## 4. Target repository layout

New code joins the existing npm workspaces (`packages/*`, `apps/*`). Names are proposals.

```
mobpilot/
├── apps/
│   ├── desktop/              existing Electron app (gains sign-in, sync, licence, gateway client)
│   ├── website/              existing landing page (gains real sign-up and pricing in S3)
│   ├── cloud-api/            NEW  S1  Fastify service: auth, orgs, members, projects, sync, files, billing, admin
│   ├── portal/               NEW  S1  React + Vite web portal (sign-in pages in S1, full portal in S2)
│   ├── ai-gateway/           NEW  S3  proxy between Claude Code and the Claude API, with metering
│   └── admin-console/        NEW  S3  Super Admin console (separate domain)
├── packages/
│   ├── shared/               existing domain types and zod schemas
│   ├── store/                existing; becomes SQLite repositories in S0 (Db interface, migrations)
│   ├── http-api/             existing local API; gains user and organization context
│   ├── cloud-contracts/      NEW  S1  zod schemas for every cloud route and sync payload (shared by all apps)
│   ├── permissions/          NEW  S1  the single can(actor, action, resource) function and role tables
│   ├── cloud-client/         NEW  S1  typed HTTP client for the cloud API (desktop and portal)
│   ├── sync-client/          NEW  S2  outbox, pull, conflict handling, evidence uploader (desktop main process)
│   └── ... existing packages unchanged (core-engine, appium-runner, web-runner, build-audit, doctor, ...)
├── infra/                    NEW  S1  Terraform for AWS (network, RDS, S3, ECS, SQS, secrets)
├── docker-compose.yml        NEW  S1  local Postgres, MinIO (S3), Mailpit for developers
└── .gitlab-ci.yml            NEW  S0  CI pipeline
```

Rules:
- `apps/*` may import `packages/*`; packages never import apps.
- Only `cloud-api`, `ai-gateway` and `admin-console` hold server secrets.
- `permissions` and `cloud-contracts` have no Node or browser specific imports, so the desktop, server and portal can all use them.

## 5. Cross-cutting conventions (set once in S1)

| Topic | Convention (proposed) |
|---|---|
| Cloud stack | TypeScript, Node.js 24, Fastify, PostgreSQL 16 (Decisions D1, D2) |
| SQL access | Typed query builder (Kysely proposed) plus plain numbered SQL migrations with checksums, same idea as DATABASE_DESIGN section 7 |
| Tenancy | One Postgres schema per organization (D15). `resolveTenant` returns the schema after a membership check; tenant repositories take the schema as their first argument. New schemas are provisioned by the tenant worker |
| API shape | `/cloud/v1/...`, JSON, zod-validated, OpenAPI generated from `cloud-contracts`. Errors: `{ error: { code, message, requestId } }` |
| Ids | Existing id style, widened to 8 random bytes (S0). Cloud key for synced rows is `(org_id, id)` |
| Auth | Access token (JWT, 15 min) with `sub`, `org`, `role`; server re-checks membership on every request (cache at most 60 s) |
| Config | Environment variables validated with zod at start-up; secrets from AWS Secrets Manager; never in the repo |
| Logging | pino JSON, request id on every line, tokens and prompt content never logged |
| Feature flags | Desktop: `cloud` (off by default until S3). Cloud: simple per-environment and per-organization flags table |
| Testing | Vitest everywhere; Postgres integration tests against a real database (Docker); Playwright for the portal; Playwright `_electron` for the desktop |
| Definition of done | [04-delivery-plan.md section 11](../04-delivery-plan.md#11-definition-of-done-every-task) |

---

## 6. Phase S0: Foundation

**Goal:** the desktop app stores data in SQLite with real principals and an audit log, and every merge runs CI. Nothing visible changes for users.

**Demo at the end:** an existing workspace upgrades to SQLite on first start, all features work as before, and the CI pipeline is green.

### 6.1 Build steps

| # | Step | Where | Done when |
|---|---|---|---|
| 1 | Minimal CI: install, typecheck, lint, unit tests on every merge (Decision D24) | `.gitlab-ci.yml` | Pipeline runs on every merge request and blocks on failure |
| 2 | `Db` interface over `node:sqlite`, migration runner with checksums, M001 schema | `packages/store/src/db/` | Migrations apply on an empty database; checksum mismatch stops start-up (DATABASE_DESIGN 7) |
| 3 | Repositories for every existing entity and a `Store` façade with the same methods as today | `packages/store/src/repos/`, `store.ts` | All existing `http-api` tests pass with no changes |
| 4 | JSON → SQLite importer: one transaction, idempotent, reports bad files, keeps the JSON tree read-only as a backup | `packages/store/src/import/` | Importer passes on 5 internal workspaces with matching counts and file hashes |
| 5 | Relative document paths; ids widened to 8 random bytes | `packages/store`, `packages/shared` | No absolute path left in the database; old ids still accepted |
| 6 | Transactional TC/BUG codes; `script_versions` with its own id | `packages/store` | Two parallel creates never get the same code |
| 7 | Insert-only results: `executions`, `attempts`, `test_results` with `ResultStatus` (minimum of Roadmap 1.3 needed for sync) | `packages/store`, `packages/http-api` | A result row is never updated after insert |
| 8 | Principals and per-session agent tokens kept in memory (not in `mcp.json`); `requireProject` on every project route; drop `?token=` in favour of short-lived signed URLs | `packages/http-api/src/security/`, `server.ts` | Security tests: wrong token, wrong project and missing principal are all refused |
| 9 | Hash-chained `audit_log` written in the same transaction as each change | `packages/store`, `packages/http-api` | Verify endpoint detects a changed row |
| 10 | Backup (`VACUUM INTO` + zip) and offline restore | `packages/store`, desktop settings | Restore of a backup reproduces the same counts |
| 11 | Agent process gets only an allow-listed environment, not all of `process.env` | `packages/ai-orchestrator/src/session.ts` | Test shows unrelated variables are not passed |
| 12 | Packaged build check on Windows and Linux | `apps/desktop` | Installers start, import a workspace and run a test |

### 6.2 Changes to existing code

- `packages/store`: largest change of the phase. Keep the public `Store` API stable so routes and the UI need no change.
- `packages/http-api/src/context.ts`: request context gains `principal` (`user` today, real user ids from S1).
- `packages/shared/src/index.ts`: `createdBy` / `actor` become principal ids; old string values import as `user:local`.

### 6.3 Exit gate

S0 exit in [SOW section 8](../01-scope-of-work.md#8-phases-and-exit-criteria). In addition: CI green for 2 weeks on `main`, and no data loss in importer tests.

### 6.4 Spikes to run during S0 (prepare S1 and S3)

| Spike | Question | Output |
|---|---|---|
| SP-1 Identity provider | Cognito vs Auth0 vs Clerk: cost at 2,000 users, MFA, social login, India region, custom token claims | Recommendation for Decision D3 |
| SP-2 Desktop sign-in | PKCE with a loopback redirect from Electron on Windows and Linux, including firewall prompts | Working prototype in a branch |
| SP-3 Postgres RLS | `SET LOCAL app.org_id` with a connection pool; cost of RLS on a 1-million-row table | Benchmark and pattern for S1 |
| SP-4 AI gateway | Claude Code CLI with `ANTHROPIC_BASE_URL` and `ANTHROPIC_AUTH_TOKEN` against a minimal proxy: streaming, usage figures, token refresh in a running session (Decision D19) | Prototype proxy and a written answer |

---

## 7. Phase S1: Cloud foundation

**Goal:** a user signs up, creates an organization, invites a teammate, and both sign in to the desktop app and see only their organization's projects (still stored locally). Isolation is proven by tests.

**Demo at the end:** two organizations created on staging; a member of organization A cannot read anything of organization B through any route; desktop sign-in through the browser; an expired trial puts the desktop into read-only mode.

### 7.1 Build steps

| # | Step | Where | Done when |
|---|---|---|---|
| 1 | Confirm decisions D1 to D4, D7, D12, D14, D21, D22 | SOW section 12 | Signed off by the product owner |
| 2 | Update SECURITY_ARCHITECTURE and DATABASE_DESIGN for multi-tenant use | `docs/` | Reviewed |
| 3 | Local developer stack: Postgres, MinIO, Mailpit | `docker-compose.yml` | `docker compose up` then `npm run dev:cloud` works on a new machine |
| 4 | AWS baseline with Terraform: VPC, RDS, S3, ECS, Secrets Manager; dev and staging | `infra/` | `terraform apply` creates staging from scratch |
| 5 | `cloud-contracts` package with the first schemas (auth, orgs, members) | `packages/cloud-contracts` | Used by both the API and the portal |
| 6 | Cloud API skeleton: health, error model, logging, request id, OpenAPI, tenancy transaction hook | `apps/cloud-api` | Health check deployed to staging |
| 7 | Migration C001: users, organizations, memberships, project_members, invitations, sessions, staff_users, audit_log, RLS policies | `apps/cloud-api/migrations` | RLS test: a query without `app.org_id` returns no rows |
| 8 | **Isolation test harness**: two seeded organizations; for every route, calls with the other organization's ids must fail with `not_found` | `apps/cloud-api/test/isolation` | Runs in CI; a new route without an isolation test fails the pipeline |
| 9 | Identity provider integration; our own access and refresh tokens with rotation and reuse detection | `apps/cloud-api/src/modules/auth` | WF01 and WF03 token acceptance criteria pass |
| 10 | Sign-up, verification, password reset, sign out of all devices | `apps/cloud-api`, `apps/portal` | WF01-AC set passes |
| 11 | Organizations, invitations, roles, project membership, seat count, Viewer cap | `apps/cloud-api/src/modules/orgs`, `members` | WF02-AC set passes |
| 12 | `permissions` package: `can()` and role tables from the data model; used by the cloud API and the local API | `packages/permissions` | Table-driven tests cover every row of the permission matrix |
| 13 | Portal shell: sign-in, sign-up, organization switcher, members page | `apps/portal` | Playwright tests for WF01 and WF02 happy paths |
| 14 | Desktop sign-in: system browser, PKCE, loopback, tokens in `safeStorage`, organization switcher | `apps/desktop/src/main/auth/`, renderer `features/account/` | WF03 sign-in criteria pass on Windows and Linux |
| 15 | Licence check and signed offline licence (7 days); read-only mode | `apps/desktop/src/main/licence.ts`, `packages/http-api` | Expired trial blocks writes in the local API, not only in the UI |
| 16 | Email service with our domain (SPF, DKIM, DMARC) and templates | `apps/cloud-api/src/modules/notifications` | Verification and invitation emails pass spam checks |
| 17 | Signed Windows installer in CI | `apps/desktop/electron-builder.yml`, CI | SmartScreen shows the WebMobTech publisher |

### 7.2 Changes to existing code

- `packages/http-api/src/server.ts`, `context.ts`: when `cloud` is on, each request carries `userId`, `orgId` and role from the signed-in session; `can()` is checked on every route.
- `packages/store`: `org_id`, `created_by`, `updated_by` columns added locally (migration M00x) so data is ready for sync in S2.
- `apps/desktop/src/main/index.ts`: start the auth module before the local API; show the sign-in screen when `cloud` is on and nobody is signed in.
- Renderer `store/app.ts`: new `account` view; organization switcher in the header.

### 7.3 Cloud routes added (see workflows for the full lists)

`/cloud/v1/auth/*`, `/cloud/v1/me`, `/cloud/v1/orgs/*`, `/cloud/v1/orgs/{org_id}/members/*`, `/cloud/v1/orgs/{org_id}/invitations/*`, `/cloud/v1/orgs/{org_id}/projects` (metadata only), `/cloud/v1/licence`.

### 7.4 Exit gate

S1 exit in [SOW section 8](../01-scope-of-work.md#8-phases-and-exit-criteria). Isolation suite covers 100% of routes.

---

## 8. Phase S2: Sync and web portal

**Goal:** a team shares one project across machines, and managers and clients see it in the portal.

**Demo at the end:** tester A runs tests offline on machine 1; tester B edits test cases on machine 2; both reconnect and see each other's work within 30 seconds; a conflicting edit is shown, not lost; a client opens a shared report through an expiring link.

### 8.1 Build steps

| # | Step | Where | Done when |
|---|---|---|---|
| 1 | Migration C002: project data tables with `org_id`, `revision`, `deleted_at`, `org_revisions`, `blobs`, `sync_conflicts`, `reports`, `comments`, `share_links` | `apps/cloud-api/migrations` | Isolation harness extended to every new table |
| 2 | Local migration: `revision`, `base_revision`, `deleted_at`, `sync_state`, `sync_outbox`, `sync_meta`, `blob_uploads` | `packages/store` | Every local write also writes an outbox row in the same transaction |
| 3 | Sync API: `POST /sync/push` (batch, idempotent), `GET /sync/pull?since=` (per-organization revision cursor) | `apps/cloud-api/src/modules/sync` | WF04 push and pull criteria pass |
| 4 | Conflict rules per entity (field-level merge, conflict record) on the server | `apps/cloud-api/src/modules/sync/merge/` | Property tests: no accepted change is ever lost |
| 5 | Evidence storage: pre-signed URLs, multipart upload, SHA-256 dedupe at `org/<org_id>/blobs/<sha256>` | `apps/cloud-api/src/modules/files` | Upload resumes after a kill; duplicate upload stores nothing new |
| 6 | Desktop sync client: outbox worker, pull loop, back-off, status in the UI | `packages/sync-client`, desktop main | WF04 offline and retry criteria pass |
| 7 | Conflict UI on the desktop | renderer `features/sync/` | User can keep either version or merge |
| 8 | Local project migration to an organization, with count and hash verification and a kept local copy | `packages/sync-client/src/migrate/`, renderer | WF04 migration criteria pass on internal workspaces |
| 9 | Portal: organization dashboard, project view, test cases, runs, bugs with evidence | `apps/portal` | WF05 portal criteria pass |
| 10 | Reports: server-side PDF from stored results only | `apps/cloud-api/src/modules/reports` | Report numbers match the desktop for the same run |
| 11 | Client sharing: Viewer invitations, share links with expiry, revocation, view count | `apps/cloud-api`, `apps/portal` | WF05 sharing criteria pass, including expired and revoked links |
| 12 | Organization-level Jira and ClickUp connections; filing runs server-side through an SSRF-safe client that blocks private networks | `apps/cloud-api/src/modules/integrations` | A private IP target is refused |
| 13 | Sync chaos and performance suite: offline, kill mid-upload, duplicate retries, clock skew, 1,000 cases, 5 GB evidence | `packages/sync-client/test/chaos`, CI nightly | Runs nightly on staging; failure blocks the release |

### 8.2 Changes to existing code

- `packages/store`: every write path goes through one repository method that also writes the outbox row.
- `packages/integrations`: shared filing logic moves to a package both the desktop and the cloud API can use; the desktop keeps per-machine filing for local-only mode.
- Renderer: sync status indicator in the header; conflicts list; "Move project to organization" in project settings.

### 8.3 Exit gate

S2 exit in [SOW section 8](../01-scope-of-work.md#8-phases-and-exit-criteria). Nightly chaos suite green for 7 days in a row.

---

## 9. Phase S3: Launch readiness

**Goal:** a company can find us, sign up, pay, and use the agent on our AI account within plan limits; we can run the platform safely.

**Demo at the end:** a new organization buys the Team plan in the payment sandbox, gets a GST invoice, runs an agent session through the gateway, reaches 80% of its AI allowance and gets the warning, buys a usage pack; the Super Admin sees the organization, its usage and revenue.

### 9.1 Build steps

| # | Step | Where | Done when |
|---|---|---|---|
| 1 | Migration C003: plans, plan_prices, billing_profiles, subscriptions, invoices, refunds, billing_events, usage tables, ai_rate_cards, ai_sessions, support_grants, app_versions, channel_policies | `apps/cloud-api/migrations` | Isolation harness extended |
| 2 | Billing module with a provider interface; Razorpay (INR, UPI, GST invoices) then Stripe | `apps/cloud-api/src/modules/billing` | WF06 checkout, renewal and failed-payment criteria pass in sandboxes |
| 3 | Webhook handlers: signature check, once-only processing, out-of-order events | `apps/cloud-api/src/modules/billing/webhooks` | Replayed and reordered events change nothing twice |
| 4 | Limit checks at every enforcement point (invite, project create, storage, agent session start, write routes) | `apps/cloud-api`, `packages/permissions` | WF06 limit criteria pass |
| 5 | AI gateway service: session token check, allowance and concurrency check, forward with streaming, usage events | `apps/ai-gateway` | WF07 criteria pass; company key only in the gateway |
| 6 | Desktop starts Claude Code through the gateway (`ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`); personal login only in development builds | `packages/ai-orchestrator/src/process.ts`, `config.ts`, `session.ts`; `packages/doctor` | A production build never reads a personal Claude login |
| 7 | Usage roll-ups, 80% and 100% warnings, usage packs | `apps/cloud-api/src/modules/usage`, portal | WF07 allowance criteria pass |
| 8 | Monthly reconciliation report against the provider invoice | `apps/cloud-api/src/jobs/reconcile` | Total within 2% on staging data |
| 9 | Super Admin console with MFA and IP allow-list; support grants | `apps/admin-console`, `/admin/v1` routes | WF08 criteria pass; customer tokens cannot reach admin routes |
| 10 | Notifications: trial, payment, usage, run finished, new bug | `apps/cloud-api/src/modules/notifications`, SQS workers | Each email has a test with Mailpit |
| 11 | Auto-update with beta and stable channels; minimum version enforced | `apps/desktop` (electron-updater), `app_versions`, `channel_policies` | WF09 update criteria pass |
| 12 | Website: real sign-up, pricing from the plan catalogue, downloads, demo request, legal pages | `apps/website` | Sign-up form creates a real account on staging |
| 13 | Monitoring, alerting, backups with a restore drill, runbooks, production environment | `infra/`, `docs/runbooks/` | Restore drill meets RPO 15 min and RTO 4 h |
| 14 | Load test at launch scale (200 organizations, 2,000 users) | CI, staging | API p95 targets met |
| 15 | External security assessment and fixes | all | No open critical or high findings |
| 16 | Legal: privacy policy, terms, DPA, sub-processor list | `apps/website` | Approved by management and legal |

### 9.2 Changes to existing code

- `packages/ai-orchestrator`: gateway mode; the cost shown per turn comes from the gateway's usage event, not only from `total_cost_usd`.
- `packages/doctor`: the "Claude login" check becomes "AI gateway reachable" in production builds.
- `apps/desktop/electron-builder.yml`: `publish` block for update feeds; signing in CI.

### 9.3 Exit gate

S3 exit in [SOW section 8](../01-scope-of-work.md#8-phases-and-exit-criteria). The `cloud` flag is switched on by default for new installs.

---

## 10. Phase S4: Private beta

**Goal:** 3 to 5 real organizations use MobPilot every week on real projects.

| # | Step | Owner | Done when |
|---|---|---|---|
| 1 | Pick pilots, agree goals and success measures | Product and QA lead | Signed pilot agreements |
| 2 | Onboard: migrate their local projects, train, open a support channel | Product and QA lead, desktop dev | Each pilot runs a full test cycle |
| 3 | Weekly check-ins, feedback log, bug triage within 1 working day | Product and QA lead, QA | Feedback log reviewed weekly |
| 4 | Measure AI cost, storage and sync health per organization | Backend | Cost per organization report |
| 5 | Fix critical and high issues; hot-fix releases through the beta channel | All | No open critical bugs |
| 6 | Set AI units, plan limits and prices (Decision D17) | Product owner | Pricing approved |
| 7 | Beta report | Product and QA lead | Approved by the product owner |

---

## 11. Phase S5: Public launch

| # | Step | Done when |
|---|---|---|
| 1 | Open registration and live payments | First paying customer from the website |
| 2 | Support process: help center, ticket handling, response-time targets | Support runbook published |
| 3 | On-call rota and incident process | First on-call week completed |
| 4 | Post-launch backlog: SSO, EU region, bring-your-own AI key, macOS build | Prioritised by the product owner |

---

## 12. Branching and environments while we build

| Item | Rule |
|---|---|
| Trunk | `main` is always releasable. SaaS code merges behind the `cloud` flag |
| Branches | Short-lived feature branches named `saas/<phase>-<topic>`, for example `saas/s1-desktop-sign-in`. Merge within 5 working days |
| Current `SaaS` branch | Holds the SaaS documents and the landing page. Merge it into `main` before S1 coding starts, then work on feature branches |
| Reviews | One reviewer for normal changes; two (one from QA) for auth, permissions, sync, billing and the gateway |
| Environments | Local (Docker) → dev (every merge) → staging (release candidates, payment sandbox, gateway with a low spend cap) → production |
| Releases | Desktop: beta channel first, then stable. Cloud: rolling deploys with database migrations that are backward compatible for one desktop version (N-1) |

## 13. What we start this week

| # | Task | Owner | Output |
|---|---|---|---|
| 1 | Merge the `SaaS` branch into `main`; agree this document | Product and QA lead | Approved plan |
| 2 | Set up minimal CI (S0 step 1) | DevOps, QA | Green pipeline on `main` |
| 3 | Start the `Db` interface and M001 (S0 step 2) | Desktop dev | Merge request with migration tests |
| 4 | Start spikes SP-1 (identity) and SP-3 (RLS) | Backend | Written recommendations by the end of week 2 |
| 5 | Start spike SP-4 (AI gateway with Claude Code) | Backend | Prototype and answer to Decision D19 |
| 6 | Collect 5 internal workspaces for importer and migration tests | QA | Anonymised test corpus |
| 7 | Book the decisions meeting for D1 to D4 and D7 | Product owner | Decisions recorded in the SOW |

## 14. Risks specific to the build

| Risk | Where it hits | Mitigation |
|---|---|---|
| SQLite migration takes longer than planned | Blocks S2 | Start S1 cloud work in parallel; S1 does not need sync |
| Claude Code cannot refresh the gateway token inside a running session | S3 gateway | Spike SP-4 in S0; fallback: restart the CLI turn with a new token |
| RLS slows queries | S1 and S2 | Spike SP-3; indexes on `(org_id, …)`; keep RLS as a second layer, not the only one |
| Desktop sign-in blocked by firewalls or antivirus on Windows | S1 | Spike SP-2; fallback to a device-code flow |
| Flag drift: local-only mode breaks while cloud mode is built | Every phase | CI runs the regression suite with the flag off and on |
| Too much work in progress across 5 apps | Every phase | One vertical slice at a time; demo every 2 weeks |

## Change log

| Version | Date | Change |
|---|---|---|
| 0.1 | 30 Nov 2026 | First draft |
