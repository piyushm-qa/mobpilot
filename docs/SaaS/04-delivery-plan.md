# MobPilot SaaS: Delivery Plan

| | |
|---|---|
| Version | 0.1 (draft) |
| Date | 27 Nov 2026 |
| Status | Proposed. Durations are indicative and will be confirmed at the end of S0 |
| Related | [Scope of work](01-scope-of-work.md), [Target architecture](02-target-architecture.md), [QA and test plan](06-qa-and-test-plan.md), [Release workflow](workflows/09-release-and-deployment.md) |

## 1. How to read this plan

- Phases **S0 to S5** match the [scope of work](01-scope-of-work.md#8-phases-and-exit-criteria). "Roadmap 1.x" refers to the existing [IMPLEMENTATION_ROADMAP](../IMPLEMENTATION_ROADMAP.md).
- Each task has an id, an owner role, a size and its dependencies.
- Sizes: **S** up to 3 days, **M** up to 2 weeks, **L** up to 4 weeks (one person). Anything bigger is split.
- Owner roles: **BE** backend, **FE** frontend, **DT** desktop, **QA**, **DO** DevOps, **UX** designer, **PO** product owner, **PL** product and QA lead.

## 2. Timeline at a glance (indicative)

| Phase | Indicative length | Runs in parallel with |
|---|---|---|
| S0 Foundation | Until the S0 exit list is done (in progress) | S1 design work (S1-01 to S1-04) |
| S1 Cloud foundation | About 6 weeks | Late S0 tasks |
| S2 Sync and web portal | About 6 to 8 weeks | |
| S3 Launch readiness | About 5 to 6 weeks | |
| S4 Private beta | About 4 to 6 weeks | Fixes and pricing work |
| S5 Public launch | Ongoing | |

S1 to S4 take about 5 to 6 months after S0 with the team in [SOW section 9](01-scope-of-work.md#9-team-roles-and-responsibilities). Fewer people means a longer plan, roughly in proportion.

```mermaid
flowchart LR
  S0[S0 Foundation] --> S1[S1 Cloud foundation]
  S1 --> S2[S2 Sync and web portal]
  S2 --> S3[S3 Launch readiness]
  S3 --> S4[S4 Private beta]
  S4 --> S5[S5 Public launch]
  S1 -. CI, installers .-> S3
```

## 3. S0 Foundation

Goal: finish the parts of the existing roadmap that SaaS depends on. These tasks are already in the roadmap; this list fixes **which** of them must be done before S1 and S2.

| Id | Task | Roadmap ref | Owner | Size | Depends on |
|---|---|---|---|---|---|
| S0-01 | `Db` interface, migration runner, M001 schema on SQLite | 1.2 | DT | L | |
| S0-02 | Repositories and Store façade over SQLite | 1.2 | DT | L | S0-01 |
| S0-03 | JSON → SQLite importer, tested on copies of our own team's internal workspaces (anonymised where they hold client data) | 1.2 | DT, QA | M | S0-02 |
| S0-04 | Relative document paths | 1.2 | DT | S | S0-02 |
| S0-05 | Transactional TC/BUG codes, script_versions | 1.2 | DT | M | S0-02 |
| S0-06 | Backup and restore | 1.2 | DT | M | S0-02 |
| S0-07 | Principals, per-session tokens, `requireProject` | 1.5 | DT | M | S0-02 |
| S0-08 | Audit log table | 1.5 | DT | S | S0-02 |
| S0-09 | Result status and insert-only results (minimum needed for sync) | 1.3 | DT | M | S0-02 |
| S0-10 | Regression suite for current features in CI (first pipeline) | new | QA, DO | M | |
| S0-11 | Packaged build check on Windows and Linux | 1.2 | DT, QA | S | S0-01 |

**Exit:** S0-01 to S0-11 done; importer passes on at least 5 internal workspaces with matching counts and file hashes; regression suite green.

## 4. S1 Cloud foundation

Goal: accounts, organizations, roles and desktop sign-in, with isolation proven by tests.

| Id | Task | Owner | Size | Depends on |
|---|---|---|---|---|
| S1-01 | Decisions D1 to D4 and D7 confirmed (stack, database, identity, storage, email) | PL, PO, BE | S | |
| S1-02 | Update SECURITY_ARCHITECTURE and DATABASE_DESIGN for multi-tenant | BE, DT | M | S1-01 |
| S1-03 | AWS accounts, Terraform/CDK baseline, dev and staging environments | DO | M | S1-01 |
| S1-04 | CI pipeline for cloud: lint, typecheck, unit, integration, migrations | DO, QA | M | S1-03 |
| S1-05 | Cloud API skeleton: Fastify, OpenAPI, error model, logging, health checks | BE | M | S1-03 |
| S1-06 | Postgres schema: users, organizations, memberships, project_members, invitations, sessions, audit_log; RLS policies | BE | M | S1-05 |
| S1-07 | Identity provider integration, our own access and refresh tokens | BE | M | S1-06 |
| S1-08 | Sign-up, verification, password reset, sign out of all devices | BE, FE | M | S1-07 |
| S1-09 | Organizations, invitations, roles, project membership, seat count | BE | M | S1-06 |
| S1-10 | Shared permission function `can()` used by cloud and local API | BE, DT | M | S1-09 |
| S1-11 | Minimal web pages: sign-up, sign-in, organization, members | FE, UX | M | S1-08 |
| S1-12 | Desktop browser sign-in (PKCE, loopback), token storage, organization switcher | DT | M | S1-07 |
| S1-13 | Licence check and signed offline licence | BE, DT | M | S1-12 |
| S1-14 | Cross-organization isolation test suite on every route, in CI | QA, BE | M | S1-09 |
| S1-15 | Email service with own domain (SPF, DKIM, DMARC), templates | DO, BE | S | S1-03 |
| S1-16 | Desktop CI build, code-signing certificate, first signed installer | DO, DT | M | S0-11 |

**Exit:** see [SOW section 8](01-scope-of-work.md#8-phases-and-exit-criteria).

## 5. S2 Sync and web portal

| Id | Task | Owner | Size | Depends on |
|---|---|---|---|---|
| S2-01 | Cloud project data tables with org_id, revision, tombstones; RLS | BE | M | S1-06 |
| S2-02 | Sync API: push batch, pull since revision, idempotency | BE | L | S2-01 |
| S2-03 | Evidence storage: pre-signed URLs, multipart upload, SHA-256 dedupe | BE | M | S2-01 |
| S2-04 | Desktop sync client: outbox, pull, retries, status UI | DT | L | S2-02, S0-09 |
| S2-05 | Conflict handling and conflict UI | DT, BE, UX | M | S2-04 |
| S2-06 | Desktop evidence uploader and download-on-demand | DT | M | S2-03 |
| S2-07 | Local project migration to an organization, with verification | DT | M | S2-04, S2-06 |
| S2-08 | Portal: organization dashboard, project view, test cases, runs, bugs | FE | L | S2-02 |
| S2-09 | Portal: reports view and PDF download (server-side rendering) | FE, BE | M | S2-08 |
| S2-10 | Client sharing: Viewer invites, share links, expiry, revocation | BE, FE | M | S2-08 |
| S2-11 | Organization-level Jira/ClickUp connections, server-side filing | BE | M | S2-01 |
| S2-12 | Sync chaos and performance tests (offline, kill mid-upload, 1,000 cases, 5 GB) | QA | L | S2-04 |
| S2-13 | Migration tests on copies of our own team's internal workspaces (anonymised where they hold client data) | QA | M | S2-07 |

## 6. S3 Launch readiness

| Id | Task | Owner | Size | Depends on |
|---|---|---|---|---|
| S3-01 | Plan catalogue, subscriptions, limit checks at every enforcement point | BE | M | S1-09 |
| S3-02 | Razorpay integration, GST invoices | BE | M | S3-01 |
| S3-03 | Stripe integration | BE | M | S3-01 |
| S3-04 | Billing pages: plans, checkout, invoices, payment method, cancel | FE | M | S3-02 |
| S3-05 | Dunning: past_due, reminders, read_only, reactivation | BE | S | S3-02 |
| S3-06 | AI gateway service: token check, forwarding, streaming, usage events | BE | L | S1-07 |
| S3-07 | Desktop: start the agent through the gateway | DT | M | S3-06 |
| S3-08 | Usage roll-ups, allowance checks, 80%/100% warnings, usage packs | BE, FE | M | S3-06, S3-01 |
| S3-09 | Gateway reconciliation report against the provider invoice | BE, QA | S | S3-06 |
| S3-10 | Super Admin console | FE, BE | L | S3-01 |
| S3-11 | Notifications: trial, payment, usage, run finished, new bug | BE | M | S1-15 |
| S3-12 | Auto-update with channels, minimum version | DT, DO | M | S1-16 |
| S3-13 | Public website: real sign-up, pricing, downloads, demo request, legal pages | FE, UX | M | S1-08 |
| S3-14 | Monitoring, alerting, backups, restore drill, runbooks | DO | M | S1-03 |
| S3-15 | Privacy policy, terms, DPA, sub-processor list | PO | M | |
| S3-16 | External security assessment and fixes | PO, BE, DT | L | most of S3 |
| S3-17 | Load test at launch scale (200 organizations, 2,000 users) | QA, DO | M | S3-14 |

## 7. S4 Private beta

| Id | Task | Owner | Size |
|---|---|---|---|
| S4-01 | Select 3 to 5 pilot organizations, agree goals and success measures | PL, PO | S |
| S4-02 | Onboard pilots (migration, training, support channel) | PL, DT | M |
| S4-03 | Weekly check-ins, feedback log, bug triage | PL, QA | ongoing |
| S4-04 | Measure AI cost and storage per organization | BE, PL | S |
| S4-05 | Fix critical and high issues | All | ongoing |
| S4-06 | Final pricing and plan limits proposal | PL, PO | S |
| S4-07 | Beta report | PL | S |

## 8. S5 Public launch

| Id | Task | Owner |
|---|---|---|
| S5-01 | Open registration, live payments | BE, PO |
| S5-02 | Launch marketing, website updates | PO, FE |
| S5-03 | Support process: help center, ticket handling, response times | PL |
| S5-04 | On-call rota and incident process | DO |
| S5-05 | Post-launch backlog: SSO, EU region, bring-your-own AI key, macOS build | PO |

## 9. Milestones

| Milestone | Proof |
|---|---|
| M1 S0 done | Importer report on 5 internal workspaces, regression suite green |
| M2 First organization signs in from the desktop | Demo recording, isolation suite green in CI |
| M3 Two testers share one project | Demo on two machines, sync suite green |
| M4 Client opens a shared report | Demo with a Viewer account and a share link |
| M5 First paid subscription (sandbox, then live) | Invoice in the gateway and in MobPilot |
| M6 Agent runs through the AI gateway | Usage report matches provider records |
| M7 Security assessment passed | Report with all critical and high findings closed |
| M8 Beta report approved | Pricing approved by the product owner |
| M9 Public launch | Registration open |

## 10. RACI

R = responsible, A = accountable, C = consulted, I = informed.

| Activity | PO | PL | BE | FE | DT | QA | DO | UX |
|---|---|---|---|---|---|---|---|---|
| Scope and priorities | A | R | C | C | C | C | I | C |
| Architecture and stack decisions | A | C | R | C | R | C | C | I |
| Cloud API and database | I | C | R/A | I | C | C | C | I |
| Desktop changes | I | C | C | I | R/A | C | I | C |
| Web portal and website | I | C | C | R/A | I | C | I | R |
| Billing and pricing | A | R | R | C | I | C | I | I |
| AI gateway and cost | A | C | R | I | C | C | C | I |
| Security and compliance | A | R | R | C | R | R | R | I |
| Testing and phase test reports | I | A | C | C | C | R | C | I |
| Infrastructure, CI/CD, monitoring | I | C | C | I | C | C | R/A | I |
| Phase sign-off | A | R | C | C | C | C | C | I |
| Private beta | A | R | C | C | C | R | I | C |

## 11. Definition of done (every task)

- Code reviewed and merged with tests.
- Acceptance criteria for the task pass in CI and on staging.
- Cross-organization isolation tests pass for any new route.
- Docs updated (API docs, workflow file, user guide if user-facing).
- No new critical or high security findings from scanners.
- Product and QA lead has accepted the demo.
