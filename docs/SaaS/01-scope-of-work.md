# MobPilot SaaS: Scope of Work

| | |
|---|---|
| Document | Scope of Work (SOW) for turning MobPilot into a SaaS product |
| Version | 0.1 (draft for review) |
| Date | 27 Nov 2026 |
| Owner | Piyush (QA / product) |
| Status | Draft. Decisions marked **Proposed** need approval before the phase that depends on them starts |
| Related | [SaaS plan and emails](../SAAS.md), [Target architecture](02-target-architecture.md), [Data model and permissions](03-data-model-and-permissions.md), [Delivery plan](04-delivery-plan.md), [Security and compliance](05-security-and-compliance.md), [QA and test plan](06-qa-and-test-plan.md), [Workflows](workflows/) |

## Contents

1. [Purpose](#1-purpose)
2. [Background: where MobPilot is today](#2-background-where-mobpilot-is-today)
3. [Objectives](#3-objectives)
4. [Product summary](#4-product-summary)
5. [In scope](#5-in-scope)
6. [Out of scope](#6-out-of-scope)
7. [Deliverables](#7-deliverables)
8. [Phases and exit criteria](#8-phases-and-exit-criteria)
9. [Team, roles and responsibilities](#9-team-roles-and-responsibilities)
10. [Assumptions](#10-assumptions)
11. [Dependencies](#11-dependencies)
12. [Decisions needed](#12-decisions-needed)
13. [Acceptance and sign-off](#13-acceptance-and-sign-off)
14. [Change control](#14-change-control)
15. [Reporting and governance](#15-reporting-and-governance)
16. [Risks](#16-risks)
17. [Glossary](#17-glossary)

---

## 1. Purpose

This document defines **what** will be built to turn MobPilot from a single-user desktop application into a commercial, multi-organization SaaS product, **what is not** part of this work, **how** the work is split into phases, and **how** each phase is accepted.

It is based on:
- the SaaS plan email sent on 26 Nov 2026 ([SAAS.md, section 3](../SAAS.md#3-the-saas-plan-email-final-as-sent));
- the current code (checked on 27 Nov 2026);
- the existing design documents in `docs/` (ARCHITECTURE, ARCHITECTURE_V2, DATABASE_DESIGN, SECURITY_ARCHITECTURE, IMPLEMENTATION_ROADMAP, TECHNICAL_GAP_ANALYSIS).

**Phase naming.** The existing [IMPLEMENTATION_ROADMAP](../IMPLEMENTATION_ROADMAP.md) already uses "Phase 1.x" for the database and reliability foundation. To avoid confusion, the SaaS phases in this document are called **S0 to S5**. Roadmap phases are written as **"Roadmap 1.2"**, **"Roadmap 1.5"** and so on.

## 2. Background: where MobPilot is today

MobPilot is an Electron desktop app (Windows and Linux builds) in which an AI agent reads requirements, writes test cases, tests Android apps and web panels on the user's own devices, and files bugs with evidence.

What matters for SaaS:

| Area | Today | What SaaS needs |
|---|---|---|
| Users and accounts | None. One anonymous local user. Actors are stored as the string `user` | Real user accounts, organizations, roles |
| Data storage | JSON files per entity under `<userData>/workspace/`. SQLite is designed (DATABASE_DESIGN) but not built yet (Roadmap 1.2) | A local database that can sync, plus a cloud database |
| Evidence files | Screenshots, videos, traces in `projects/<id>/artifacts/files/`. Uploaded documents keep **absolute** paths | Files uploaded to cloud storage, relative paths |
| Local API | Fastify on `127.0.0.1:8686`, one random token per launch | Stays. Gains a signed-in user and organization context |
| AI | The app starts the Claude Code CLI, which uses each user's own Claude login. Only per-turn cost is shown, nothing is totalled | AI requests go through our AI gateway on a company account, metered per organization |
| Integrations | Jira (email + API token) and ClickUp (personal token), stored per machine with Electron `safeStorage` | Organization-level integration settings that work for the whole team |
| Packaging | electron-builder: Windows NSIS + portable, Linux AppImage + deb. No macOS build, no code-signing certificate, no auto-update | Signed installers, auto-update, version control from the cloud |
| Tests and CI | Vitest unit tests (61 files), one Electron smoke script. No CI pipeline | CI with tenant-isolation, sync and billing tests |
| Website | Static landing page in `apps/website`, live on Vercel. Sign-up form does not send anything yet | Real sign-up, pricing, downloads, docs |

The existing design documents state "MobPilot is a single-user desktop app" (SECURITY_ARCHITECTURE section 1) and assume one local writer (DATABASE_DESIGN sections 4 and 5.6). This SOW changes those assumptions. Section 11 lists what has to be updated.

## 3. Objectives

1. Launch MobPilot as an independent commercial SaaS product with recurring subscription revenue.
2. Let any organization sign up, start a 14-day trial, invite its team and use MobPilot without help from our team.
3. Keep test execution on the customer's own machine and devices, and move accounts, collaboration, reports, billing and AI usage to the cloud.
4. Give managers and clients a web portal that needs no installation.
5. Control AI cost per organization through plan limits and usage packs.
6. Keep every existing MobPilot feature working, including Jira and ClickUp integration.
7. Guarantee that no organization can see another organization's data.

## 4. Product summary

| Component | What it is | Who uses it |
|---|---|---|
| Public website | Features, pricing, docs, sign-up, downloads | Visitors, new customers |
| MobPilot Cloud (API) | Accounts, organizations, roles, project data, sync, subscriptions, storage, audit logs | Desktop app, web portal |
| Desktop app | The existing app plus cloud sign-in, licence checks, sync and offline mode | QA Leads, QA Testers |
| Web portal | Dashboards, test cases, bugs, reports, client sharing, team and billing settings | Owners, Admins, QA Leads, Viewers / Clients |
| AI gateway | One controlled path from the desktop agent to the AI provider, with metering and limits | Desktop app (agent), Super Admin |
| Super Admin console | Our internal console for organizations, plans, usage, revenue, support, health | MobPilot team only |

Roles: Super Admin (our team), Organization Owner, Organization Admin, QA Lead, QA Tester, Viewer / Client. Full matrix in [03-data-model-and-permissions.md](03-data-model-and-permissions.md).

Plans (draft, prices set after the private beta): Free Trial, Team, Business, Enterprise. Limits in [workflows/06-subscription-and-billing.md](workflows/06-subscription-and-billing.md).

## 5. In scope

Each module lists its features and the acceptance criteria that prove it works. "Must" items are the MVP. "Should" items are planned in the same phase if time allows, otherwise they move to the next phase through change control.

### 5.1 Accounts and authentication

**Must**
- Sign up with email and password, email verification, password reset.
- Sign in to the web portal and the desktop app with the same account.
- Secure sessions: short-lived access tokens, refresh tokens, sign out, sign out of all devices.
- Password rules and lockout after repeated failed attempts.
- Account profile: name, avatar, time zone.

**Should**
- Sign in with Google and Microsoft.
- Two-step verification (authenticator app).

**Acceptance criteria**
- A new user can sign up, verify, sign in on web and desktop, reset the password and sign out of all devices.
- Unverified accounts cannot create an organization.
- 10 failed sign-ins in 15 minutes lock the account for 15 minutes (values configurable).
- Tokens are never written to logs. Refresh tokens are rotated on use.

Workflow: [workflows/01-signup-organization-trial.md](workflows/01-signup-organization-trial.md), [workflows/03-desktop-sign-in-and-licensing.md](workflows/03-desktop-sign-in-and-licensing.md).

### 5.2 Organizations and teams

**Must**
- Create an organization (name, logo, time zone) after sign-up. This starts the 14-day trial.
- A user can belong to more than one organization and switch between them.
- Invite members by email with a role. Invitations expire after 7 days and can be resent or revoked.
- Change a member's role, remove a member, transfer ownership.
- Project-level access: a member sees only the projects they are added to (Owners and Admins see all).
- Seat counting against the plan.

**Acceptance criteria**
- An invited user who accepts sees only the organization and projects they were given.
- A removed member loses web access, sync and AI gateway access within 60 seconds. If their desktop is offline, they can keep working locally until the offline licence runs out (up to 7 days), but nothing syncs.
- The organization cannot exceed its seat limit. The invite is blocked with a clear message.
- Every membership change is in the audit log.

Workflow: [workflows/02-team-invites-and-roles.md](workflows/02-team-invites-and-roles.md).

### 5.3 Desktop app integration

**Must**
- Sign in through the system browser (no password typed into the app).
- Choose the organization, then see only its projects.
- Licence check: the app works only while the organization has an active trial or subscription. A grace period applies when offline.
- Move existing local projects into an organization (one-time migration).
- Show sync status, plan, and remaining AI usage in the app.
- Minimum supported version: the cloud can tell old versions to update.

**Acceptance criteria**
- Sign-in completes in the browser and returns to the app without the user copying any code.
- With an expired trial, the app opens in read-only mode and points to the upgrade page.
- A local project with test cases, bugs, runs and evidence moves to the cloud with no data lost (checked by counts and file hashes).
- The app keeps working offline for up to 7 days (configurable) on a valid licence.

Workflow: [workflows/03-desktop-sign-in-and-licensing.md](workflows/03-desktop-sign-in-and-licensing.md), [workflows/04-cloud-sync-and-migration.md](workflows/04-cloud-sync-and-migration.md).

### 5.4 Cloud sync

**Must**
- Sync projects, documents, requirements, test cases, scripts and script versions, runs and results, bugs, reports and evidence files between the desktop app and the cloud.
- Local-first: the app writes locally first and syncs in the background. It works offline and catches up later.
- Conflict handling per entity type (rules in the workflow). No silent data loss.
- Evidence uploads are resumable and checked by SHA-256.

**Acceptance criteria**
- Two testers editing the same project on two machines both see each other's changes within 30 seconds when online.
- A run recorded offline syncs completely after reconnecting, with no duplicates.
- A conflicting edit to the same test case is shown to the user. Neither version is lost.
- 1,000 test cases and 5 GB of evidence sync without failure (performance target to be confirmed in S2).

Workflow: [workflows/04-cloud-sync-and-migration.md](workflows/04-cloud-sync-and-migration.md).

### 5.5 Web portal

**Must**
- Organization dashboard: projects, pass rates, open bugs, recent runs.
- Project view: requirements and coverage, test cases, runs and results, bugs with evidence (view and download).
- Reports: view and download PDF reports.
- Client sharing: share a report or a project dashboard with a Viewer / Client, or by a secure link that expires.
- Team, project access, organization settings, billing and AI usage pages (for the right roles).

**Acceptance criteria**
- A Viewer / Client sees only the projects or reports shared with them.
- A shared link stops working after it expires or is revoked.
- Every number in a report comes from stored results, never from AI text (same rule as ARCHITECTURE_V2 section 11).

Workflow: [workflows/05-web-portal-and-client-sharing.md](workflows/05-web-portal-and-client-sharing.md).

### 5.6 Subscriptions and billing

**Must**
- 14-day free trial without card details.
- Team and Business plans, monthly or yearly. Enterprise on a custom quote.
- Payment gateway integration, invoices with tax details (GST for India).
- Upgrade, downgrade, cancel, renewal, failed-payment handling and dunning.
- Plan limits enforced: seats, projects, AI usage, storage.

**Acceptance criteria**
- A trial organization can upgrade and pay without contacting us.
- A failed renewal gives a grace period and reminders, then limits the organization to read-only. No data is deleted.
- Limits are enforced by the cloud, not only shown in the UI.
- Invoices match payments in the gateway's records.

Workflow: [workflows/06-subscription-and-billing.md](workflows/06-subscription-and-billing.md).

### 5.7 AI gateway and usage management

**Must**
- All desktop agent AI requests go through the MobPilot AI gateway, which uses the company's commercial Claude API account.
- Usage is metered per organization, per project and per user (input tokens, output tokens, cost).
- Monthly AI allowance per plan, warnings at 80% and 100%, extra usage packs.
- Cost dashboard for the Super Admin.

**Should**
- Enterprise "bring your own AI account" option.

**Acceptance criteria**
- The desktop app no longer needs a personal Claude login (it still works with one for development builds).
- Total usage in our records matches the provider's invoice and usage report within 2% each month. Per-organization figures come from the gateway's own records, which add up to that total.
- An organization at 100% of its allowance cannot start new agent sessions until it buys a pack or the month resets. Running work is allowed to finish its current step.

Workflow: [workflows/07-ai-gateway-and-usage.md](workflows/07-ai-gateway-and-usage.md).

### 5.8 Super Admin console

**Must**
- Organizations: search, view, suspend, extend trial, change plan.
- Users: search, view, lock, resend verification.
- Usage and revenue: AI cost per organization, MRR, trials, conversions.
- Support: view an organization's settings and sync health without seeing its test data, unless the customer grants temporary access.
- Platform health: API errors, sync queue, gateway errors.

**Acceptance criteria**
- Every Super Admin action is in the audit log with the reason given.
- Support access to customer data needs the customer's approval and ends automatically.

Workflow: [workflows/08-super-admin-and-support.md](workflows/08-super-admin-and-support.md).

### 5.9 Security, data and compliance

**Must**
- Organization-level data isolation in the database and in file storage.
- Encryption in transit (TLS) and at rest.
- Audit log of important actions.
- Backups and tested restore.
- Data export and organization deletion.
- Privacy policy, terms of service, data processing agreement.
- External security assessment during S3, finished before public launch.

Details: [05-security-and-compliance.md](05-security-and-compliance.md).

### 5.10 Notifications and emails

**Must**: verification, password reset, invitation, welcome, trial ending (7, 3 and 1 day), payment success and failure, usage at 80% and 100%, run finished and new bug (in-app, email optional per user).

### 5.11 Installers, auto-update and releases

**Must**
- Code-signed Windows installer. Linux AppImage and deb.
- Automatic updates with release channels (beta, stable).
- Minimum version enforced by the cloud.

**Should**
- macOS build (needs a Mac and an Apple Developer account; see Decision D8).

Workflow: [workflows/09-release-and-deployment.md](workflows/09-release-and-deployment.md).

### 5.12 Public website

**Must**
- Replace the landing page sign-up with real registration.
- Pricing page from the plan catalogue, downloads page, docs link, contact and demo request.
- Legal pages: privacy, terms, DPA.

The current landing page is in `apps/website` and is live at https://mobpilot-website.vercel.app (V2 design).

### 5.13 Existing features carried over

Everything MobPilot does today keeps working in the SaaS version: AI test planning, test case generation, the live studio, Appium and Playwright scripts, build audit, bug reports with PDF export, Jira and ClickUp filing, webhooks, the setup wizard. Regression tests for these run in every phase.

## 6. Out of scope

These are not part of this SOW. Each needs its own scope when it is picked up.

| Item | Note |
|---|---|
| Running tests in the cloud or a cloud device farm | Testing stays on the customer's machine. A device farm is a future enhancement |
| iOS testing | Needs a Mac and the Mac agent (Roadmap D3) |
| Regression, load and security testing modules, real-world user simulation | Future modules from the 18 Nov 2026 plan, after the SaaS platform is stable |
| Single Sign-On (SAML/OIDC), SCIM | Enterprise feature after public launch |
| Multiple AI providers | The agent is built on Claude Code. We keep the option open |
| EU data region | After launch, if EU customers need it |
| Native mobile app for MobPilot itself | Not planned |
| Customer-specific custom development | Sold separately as Enterprise customization |

## 7. Deliverables

| # | Deliverable | Phase |
|---|---|---|
| D1 | Finished foundation: SQLite store, migrations, principals, audit log (Roadmap 1.2 and 1.5 items needed for SaaS) | S0 |
| D2 | Cloud API service with accounts, organizations, roles, invitations, audit log | S1 |
| D3 | Desktop app with browser sign-in, organization switcher, licence check | S1 |
| D4 | Multi-tenant database and file storage with automated isolation tests | S1 |
| D5 | Sync engine (desktop and cloud), evidence upload, local project migration | S2 |
| D6 | Web portal: dashboards, test cases, bugs, reports, client sharing | S2 |
| D7 | Billing and subscriptions, plan limits, invoices | S3 |
| D8 | AI gateway with metering, limits and usage packs | S3 |
| D9 | Super Admin console | S3 |
| D10 | Email notifications | S3 |
| D11 | Signed installers, auto-update, release pipeline, CI | S1 to S3 |
| D12 | Public website with real sign-up, pricing, downloads, legal pages | S3 |
| D13 | Security assessment report and fixes | S3 |
| D14 | Private beta report: feedback, usage, AI cost per organization, final pricing proposal | S4 |
| D15 | Public launch: open registration, onboarding, support process | S5 |
| D16 | Documentation: user guide, admin guide, API docs, runbooks | Every phase |

## 8. Phases and exit criteria

Summary only. Tasks, order and sizing are in [04-delivery-plan.md](04-delivery-plan.md).

| Phase | Goal | Exit criteria (all must pass) |
|---|---|---|
| **S0 Foundation** (in progress) | Finish the parts of the roadmap that SaaS builds on | SQLite store live with migrations; JSON importer tested on copies of our own team's internal workspaces (anonymised where they hold client data); relative document paths; principals and audit log in place; current features pass regression |
| **S1 Cloud foundation** | Accounts, organizations, roles, desktop sign-in | Two test organizations cannot read or change each other's data (automated tests on every API route); desktop sign-in and licence check work; CI runs on every merge |
| **S2 Sync and web portal** | Shared data and the portal | Sync tests show no lost or duplicated records under offline, retry and conflict cases; local projects migrate with matching counts and hashes; portal shows the same numbers as the desktop |
| **S3 Launch readiness** | Billing, AI gateway, admin console, website, security | Payments tested end to end in sandbox and live with real cards; total AI usage matches the provider's records within 2%; all critical and high security findings fixed; restore from backup tested |
| **S4 Private beta** | 3 to 5 organizations on real projects | Pilot organizations use it every week; no open critical bugs; AI cost per organization known; pricing proposal approved |
| **S5 Public launch** | Open registration | Registration open; support process running; monitoring and on-call in place |

A phase starts only when the previous phase's exit criteria are met, or when the sponsor accepts the open items in writing.

## 9. Team, roles and responsibilities

Proposed team (from the drafts; to be confirmed with management):

| Role | People | Main responsibilities |
|---|---|---|
| Product owner / sponsor | Sir (management) | Approves scope, decisions, phase exits, pricing |
| Product and QA lead | Piyush | Requirements, priorities, acceptance testing, beta coordination |
| Backend developers | 1 to 2 | Cloud API, database, sync server, billing, AI gateway |
| Frontend developer | 1 | Web portal, website, Super Admin console |
| Desktop developer | 1 | Desktop sign-in, sync client, migration, auto-update |
| QA engineer | 1 | Test plan, automation, isolation and sync tests, release checks |
| UI/UX designer | Shared | Portal, website, desktop changes |
| DevOps | Shared | Cloud setup, CI/CD, monitoring, backups |

RACI for the main activities is in [04-delivery-plan.md](04-delivery-plan.md#raci).

## 10. Assumptions

1. Test execution stays on the customer's machine. The cloud never connects to customer devices.
2. The agent stays on Claude Code. The gateway uses the company's commercial Claude API account under Anthropic's commercial terms.
3. Roadmap 1.2 (SQLite) is finished before sync work starts. Sync on top of the JSON file store is not planned.
4. Initial hosting is AWS Mumbai (ap-south-1), to be confirmed after cost evaluation.
5. The team in section 9 is available for the whole project.
6. Pilot organizations for the private beta are found by our team.
7. Prices and plan limits in this document are drafts until the end of S4.
8. Customers provide their own Android devices, emulators and test environments, as today.

## 11. Dependencies

| Dependency | Needed for | Owner |
|---|---|---|
| Roadmap 1.2 SQLite store, migrations, relative document paths | Sync (S2) | Desktop team |
| Roadmap 1.5 principals, per-session tokens, audit log | Roles and audit (S1) | Desktop team |
| Update of SECURITY_ARCHITECTURE and DATABASE_DESIGN for multi-user and multi-tenant | S1 design sign-off | Tech lead |
| AWS account and budget | S1 | Management |
| Commercial Claude API account and spend limit | S3 (gateway), earlier for testing | Management |
| Payment gateway accounts (Razorpay and/or Stripe), GST registration details | S3 | Finance |
| Code-signing certificate (Windows), optional Apple Developer account and Mac | S1 to S3 | Management |
| Email sending service and domain DNS (SPF, DKIM, DMARC) | S1 | DevOps |
| Legal review of terms, privacy policy, DPA | S3 | Management / legal |
| External security assessor | S3 | Management |

## 12. Decisions needed

| # | Decision | Proposed answer | Needed by |
|---|---|---|---|
| D1 | Cloud API language and framework | TypeScript on Node.js with Fastify, sharing types and zod schemas with the desktop app | S1 start |
| D2 | Cloud database | PostgreSQL (managed, AWS RDS) with row-level security by organization | S1 start |
| D3 | Identity: build or buy | Use a managed identity provider (for example AWS Cognito, Auth0 or Clerk) behind our own API, so sign-in, MFA and social login are not hand-built. Compare cost and India data residency in S1 week 1 | S1 start |
| D4 | File storage | S3 (Mumbai) with a per-organization prefix and pre-signed URLs | S1 |
| D5 | Web portal stack | React + Vite + Tailwind, reusing desktop renderer components where possible | S2 start |
| D6 | Payment gateway | Razorpay for India (INR, UPI, GST invoices) and Stripe for international, behind one billing module | S3 start |
| D7 | Email service | Amazon SES or Resend, with our own domain | S1 |
| D8 | macOS desktop build | Only if a Mac and Apple Developer account are approved | S3 |
| D9 | Website hosting | Keep the static site on Vercel; portal and API on AWS | S3 |
| D10 | Phase naming | S0 to S5 for SaaS, "Roadmap 1.x" for the existing plan (this document) | Now |
| D11 | One free trial per user (not per organization) | Yes, to stop repeated trials ([workflow 01](workflows/01-signup-organization-trial.md)) | S1 |
| D12 | Refresh token lifetime: sliding (30 days since last use) or fixed from sign-in | Sliding, with a 90-day absolute maximum | S1 |
| D13 | Viewer / Client cap per plan | 50 on Free Trial and Team, 500 on Business, custom on Enterprise ([workflow 02](workflows/02-team-invites-and-roles.md), [workflow 06](workflows/06-subscription-and-billing.md)) | S1 |
| D14 | Can an Admin remove another Admin | Yes; only the Owner can remove or demote the Owner | S1 |
| D15 | What happens to local data on sign-out or removal from an organization | Keep it encrypted on disk but locked; offer "remove local data" on sign-out; wipe on removal at the next online start (see [05 security](05-security-and-compliance.md) open decisions) | S1 |
| D16 | Offline grace per plan or per organization | 7 days default; Enterprise can set 1 to 30 days | S1 |
| D17 | How AI units are defined and priced per plan | Units from a versioned rate card (`ai_rate_cards`); values set from S4 beta costs ([workflow 07](workflows/07-ai-gateway-and-usage.md)) | S4 |
| D18 | Anthropic commercial terms, data retention and no-training terms for the gateway account | Confirm in writing before S3 exit | S3 |
| D19 | How a running agent gets a fresh gateway token when it expires | Desktop restarts the CLI turn with a new token, or the gateway accepts a refresh; prove in an S1 spike | S1 |
| D20 | GST registration details and invoice format | Finance to confirm GSTIN, place-of-supply rules and numbering | S3 |
| D21 | Windows code-signing certificate type (OV or EV) | EV, to avoid SmartScreen warnings | S1 |
| D22 | Infrastructure as code tool | Terraform (team-neutral, works outside AWS) | S1 |
| D23 | Retention for organizations that never pay | Read-only for 90 days after the trial, then deleted after email warnings | S3 |
| D24 | Start a minimal CI pipeline in S0 | Yes: lint, typecheck, unit tests on every merge | S0 |

## 13. Acceptance and sign-off

- Each deliverable is accepted against the acceptance criteria in section 5 and the phase exit criteria in section 8.
- The QA engineer runs the acceptance tests from [06-qa-and-test-plan.md](06-qa-and-test-plan.md) and publishes a phase test report.
- The product owner signs off each phase in writing (email is enough) within 5 working days of the demo. Open items are listed in the sign-off with an owner and date.
- A critical or high bug in a phase's scope blocks sign-off. Medium and low bugs can be accepted with a fix plan.

## 14. Change control

1. Anyone can raise a change request: what, why, who asked.
2. The product and QA lead adds impact: effort, phase, risk, cost (especially AI and infrastructure cost).
3. The product owner approves, rejects or defers.
4. Approved changes update this SOW (new version number and change log below) and the delivery plan.
5. Changes inside a running phase are accepted only if they do not move the phase exit, or the product owner accepts the delay.

## 15. Reporting and governance

| What | When | Who |
|---|---|---|
| Stand-up | Daily, 15 minutes | Delivery team |
| Progress report: done, next, risks, blockers, AI and cloud spend | Weekly | Product and QA lead to sponsor |
| Demo of finished work | Every 2 weeks | Delivery team |
| Phase review and sign-off | End of each phase | Sponsor, product and QA lead, tech lead |
| Cost review (cloud, AI, tools) | Monthly | Sponsor, DevOps |

## 16. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| High AI cost from heavy users | Margins | Plan limits, usage packs, cost dashboard from S3, beta cost analysis in S4 |
| Data visible across organizations | Severe: trust and legal | Row-level security, organization checks in every query, automated isolation tests on every API route, external assessment |
| Sync loses or duplicates data | Severe: trust | Local-first design, idempotent uploads, insert-only results, conflict records, long sync test suite |
| S0 foundation takes longer than planned | Delays everything | Track S0 as its own phase with a fixed list of items |
| Existing features break | Customer impact | Regression suite in CI, migration tests on copies of our own team's internal workspaces (anonymised where they hold client data) |
| Claude Code behaviour or terms change | Agent or cost changes | Pin CLI versions, test before upgrading, review Anthropic terms before launch |
| Scope growth | Delay | MVP list in section 5, change control in section 14 |
| Low beta adoption | Weak pricing data | Choose pilots early, support them closely, weekly check-ins |

## 17. Glossary

| Term | Meaning |
|---|---|
| Organization | A customer company account. Owns projects, members and a subscription |
| Member | A user who belongs to an organization with a role |
| Seat | A paid member slot. Viewers / Clients do not use a seat (proposed) |
| Local-first | The desktop app writes to its own database first and syncs in the background |
| AI gateway | Our service between the desktop agent and the AI provider |
| Tenant isolation | Making sure one organization's data can never be read or changed by another |
| MRR | Monthly recurring revenue |

## Change log

| Version | Date | Change |
|---|---|---|
| 0.1 | 27 Nov 2026 | First draft |
| 0.2 | 27 Nov 2026 | Aligned with the workflow, security and QA files; added decisions D11 to D24 |
