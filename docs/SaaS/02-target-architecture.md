# MobPilot SaaS: Target Architecture

| | |
|---|---|
| Version | 0.1 (draft) |
| Date | 27 Nov 2026 |
| Status | Proposed. Items marked **Decision** link to [SOW section 12](01-scope-of-work.md#12-decisions-needed) |
| Related | [Scope of work](01-scope-of-work.md), [Data model and permissions](03-data-model-and-permissions.md), [Security](05-security-and-compliance.md) |

## 1. Principles

1. **Testing stays local.** Devices, emulators, browsers and the agent run on the customer's machine. The cloud never connects to a customer device.
2. **Local-first.** The desktop app writes to its own database first and syncs in the background. Losing the network never stops a test run.
3. **Evolve, don't rewrite** (same as ARCHITECTURE_V2 AD1). The local Fastify API, `/api/v1`, the MCP server and the runners stay. SaaS adds a cloud layer and a sync client.
4. **The server decides.** Roles, plan limits, AI quotas and organization isolation are enforced by the cloud, never only in the UI (same idea as ARCHITECTURE_V2 AD8).
5. **Results come from runners, not the AI** (ARCHITECTURE_V2 AD3). Reports in the portal are built only from stored results.
6. **Every row and every file belongs to one organization.** No query or file path works without an organization id.

## 2. System overview

```mermaid
flowchart LR
  subgraph Customer machine
    UI[Desktop UI<br/>React renderer]
    LAPI[Local API<br/>Fastify 127.0.0.1]
    DB[(Local SQLite<br/>+ evidence files)]
    SYNC[Sync client]
    AG[Agent<br/>Claude Code CLI + MCP]
    DEV[Android devices<br/>emulators, Chromium]
    UI --> LAPI
    AG --> LAPI
    LAPI --> DB
    LAPI --> DEV
    SYNC <--> DB
  end

  subgraph MobPilot Cloud - AWS ap-south-1
    EDGE[CDN + WAF + load balancer]
    API[Cloud API<br/>accounts, orgs, roles, sync, billing]
    IDP[Identity provider]
    PG[(PostgreSQL<br/>schema per organization)]
    S3[(Object storage<br/>evidence, documents, reports)]
    Q[Job queue<br/>emails, reports, webhooks]
    GW[AI gateway]
    ADM[Super Admin console]
  end

  PORTAL[Web portal<br/>browser]
  WEB[Public website<br/>Vercel]
  PAY[Payment gateway<br/>Razorpay / Stripe]
  AI[Claude API<br/>company account]
  MAIL[Email service]
  TRK[Jira / ClickUp]

  SYNC -- HTTPS, signed-in user --> EDGE
  AG -- AI requests --> GW
  PORTAL --> EDGE
  WEB -- sign-up --> EDGE
  EDGE --> API
  API --> IDP
  API --> PG
  API --> S3
  API --> Q
  GW --> AI
  GW --> PG
  API <-- webhooks --> PAY
  Q --> MAIL
  Q --> TRK
  ADM --> API
```

## 3. Components

### 3.1 Desktop app (existing, extended)

What stays: Electron shell, React renderer, local Fastify API on `127.0.0.1`, MCP server, Appium and Playwright runners, build audit, doctor.

What is added:

| Addition | Purpose |
|---|---|
| Sign-in module | Browser sign-in with OAuth 2.0 Authorization Code + PKCE and a loopback redirect (RFC 8252). Stores tokens with Electron `safeStorage` |
| Organization context | Every local API request carries the signed-in user and current organization. The renderer shows an organization switcher |
| Licence check | Reads the organization's plan and status from the cloud. Caches a signed licence for offline use (7 days, configurable) |
| Sync client | Outbox of local changes, pull of remote changes, evidence uploader. Runs in the main process next to the local API |
| Migration tool | One-time move of existing local projects into an organization |
| AI gateway client | Starts the Claude Code CLI with the gateway URL and a short-lived session token instead of the user's own login |
| Auto-update | electron-updater with beta and stable channels; the cloud can set a minimum version |

The local API token per launch stays as it is. The local API never accepts requests from outside `127.0.0.1`.

### 3.2 Cloud API

- **Decision D1:** TypeScript on Node.js with Fastify, so the zod schemas and domain types in `packages/shared` are reused on both sides.
- Stateless containers behind a load balancer (AWS ECS Fargate proposed), so it scales out.
- Versioned REST API: `/cloud/v1/...`. OpenAPI document generated from the schemas.
- Every request resolves `user_id`, `org_id` and role from the access token, then sets the database session to that organization (see 3.3).
- Modules: `auth`, `orgs`, `members`, `projects`, `sync`, `files`, `reports`, `sharing`, `billing`, `usage`, `notifications`, `admin`, `audit`.

### 3.3 Database

- **Decision D2:** PostgreSQL on AWS RDS (Mumbai), Multi-AZ in production.
- **Decision D15 (30 Nov 2026): one Postgres schema per organization.** Each organization's data lives in its own schema `org_<id>`; shared tables (users, sessions, the `organizations` registry, `memberships`, the platform audit log) stay in `public`. Tenant tables may reference `public` tables, never the other way round. This replaces the earlier `org_id` column + row-level security design: a bad query or a dropped table in one organization cannot touch another. The API connects as a role with data rights only (no CREATE, DROP, ALTER or TRUNCATE, no UPDATE/DELETE on audit logs); a background worker connected as the schema owner creates and migrates a new organization's schema. Implementation: `apps/new_api` (readme "Organization schemas").
- Migrations in two sets, `public` and tenant (run once per organization schema), with `npm run migrate`, `migrate:tenant` and `migrate:tenants` (apps/new_api).
- Insert-only tables for results, usage events and audit log.

Data model: [03-data-model-and-permissions.md](03-data-model-and-permissions.md).

### 3.4 File storage

- **Decision D4:** Amazon S3 in Mumbai, private bucket, server-side encryption.
- Keys: `org/<org_id>/blobs/<sha256>`. Files are content-addressed by SHA-256 and stored once per organization, so retries and copies never create duplicates. The database (`blobs` table) records which projects use each file.
- Upload and download only through **pre-signed URLs** that expire in 15 minutes and are issued after a permission check.
- Large files (videos) use multipart upload so they can resume.

### 3.5 Identity

- **Decision D3:** a managed identity provider handles passwords, verification, MFA and social login. Our API keeps its own `users` table linked by the provider's subject id and issues **our own** access tokens with organization and role claims.
- Access token: JWT, 15 minutes. Refresh token: rotating, 30 days, revocable. "Sign out of all devices" revokes all refresh tokens for the user.

### 3.6 Web portal

- **Decision D5:** React + Vite + Tailwind single-page app on CloudFront, calling the cloud API.
- Reuses components from the desktop renderer where possible (tables, bug view, coverage charts).
- Separate routes for Viewers / Clients that only show shared items.

### 3.7 AI gateway

- A separate service, so it can scale and be rate-limited on its own.
- The desktop app starts the Claude Code CLI with `ANTHROPIC_BASE_URL` set to the gateway and `ANTHROPIC_AUTH_TOKEN` set to a **short-lived gateway token** issued for that agent session (organization, project, user, session id). The CLI's LLM gateway support makes this possible without changing the agent.
- The gateway checks the token and the organization's remaining allowance, forwards the request to the Claude API with the company key, reads the usage figures from the response (including streamed responses) and writes a usage event.
- The company API key never leaves the gateway.
- The gateway re-checks the session token against `ai_sessions` and the organization status at least every 60 seconds, so a removed member or a suspended organization stops using AI within a minute.
- Details: [workflows/07-ai-gateway-and-usage.md](workflows/07-ai-gateway-and-usage.md).

### 3.8 Background jobs

A queue (Amazon SQS proposed) and workers for: emails, report rendering, Jira/ClickUp filing from the cloud, outbound webhooks, usage roll-ups, trial and dunning reminders, data export and deletion.

### 3.9 Billing

- **Decision D6:** one billing module with a provider interface; Razorpay for India, Stripe for international.
- The cloud is the source of truth for plan and limits. Payment provider webhooks update subscription state; the API verifies webhook signatures and handles each event once (idempotency key).
- Details: [workflows/06-subscription-and-billing.md](workflows/06-subscription-and-billing.md).

### 3.10 Public website

- Static site in `apps/website`, hosted on Vercel (Decision D9).
- Sign-up and demo forms call the cloud API (`/cloud/v1/public/...`) with rate limiting and bot protection.

### 3.11 Super Admin console

- A separate web app (or a protected area of the portal) on a separate domain, only for MobPilot staff, with MFA required and IP allow-listing.
- Uses admin-only API routes that are not reachable with customer tokens.

## 4. Environments

| Environment | Purpose | Data |
|---|---|---|
| Local | Developer machines, Docker Compose for Postgres, S3 (MinIO) and the API | Fake data |
| Dev | Shared integration on every merge to `main` | Fake data |
| Staging | Release candidates, payment sandbox, gateway with a low spend cap | Fake data, copies of anonymised test workspaces |
| Production | Customers | Real data |

Infrastructure as code (Terraform or AWS CDK) for every environment. Secrets in AWS Secrets Manager.

## 5. Key data flows

| Flow | Path | Detail |
|---|---|---|
| Sign-up | Website → Cloud API → identity provider → email | [01-signup-organization-trial](workflows/01-signup-organization-trial.md) |
| Desktop sign-in | Desktop → system browser → identity → loopback redirect → Desktop | [03-desktop-sign-in-and-licensing](workflows/03-desktop-sign-in-and-licensing.md) |
| Sync | Local DB outbox → Cloud API → Postgres / S3, then other desktops pull | [04-cloud-sync-and-migration](workflows/04-cloud-sync-and-migration.md) |
| Agent AI call | CLI → AI gateway → Claude API; usage event → Postgres | [07-ai-gateway-and-usage](workflows/07-ai-gateway-and-usage.md) |
| Client sharing | Portal → share link → Viewer | [05-web-portal-and-client-sharing](workflows/05-web-portal-and-client-sharing.md) |
| Payment | Portal → payment page → provider webhook → Cloud API | [06-subscription-and-billing](workflows/06-subscription-and-billing.md) |

## 6. Non-functional targets (proposed, confirm in S1)

| Area | Target |
|---|---|
| Availability (cloud API, portal) | 99.5% monthly in the first year |
| API latency | p95 under 300 ms for reads, under 800 ms for writes (excluding file transfer) |
| Sync delay | Changes visible on other machines within 30 s when online |
| Recovery | RPO 15 minutes (point-in-time recovery), RTO 4 hours |
| Scale at launch | 200 organizations, 2,000 users, 50 GB evidence per month |
| Security | OWASP ASVS level 2 for the cloud API, web portal, AI gateway and Super Admin console |

## 7. What changes in existing design documents

| Document | Change needed |
|---|---|
| SECURITY_ARCHITECTURE section 1 ("single-user desktop app") | Add the multi-user, multi-tenant threat model and the cloud trust boundaries |
| SECURITY_ARCHITECTURE section 3.2 ("user may access any project") | Project access follows organization role and project membership |
| DATABASE_DESIGN | Add `org_id`, real user ids in `created_by` / `actor`, sync fields (revision, tombstones, `updated_by`) |
| DATABASE_DESIGN section 5.6 (locks released on startup) | Locks stay local; shared state lives in the cloud |
| ARCHITECTURE section 4 (user's own Claude login) | Agent uses the AI gateway; own login only for development |
| INSTALL | Remove the need to install and sign in to Claude Code for customers; add code-signed installers and auto-update |
