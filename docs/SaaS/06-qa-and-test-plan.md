# MobPilot SaaS: QA and Test Plan

| | |
|---|---|
| Version | 0.1 (draft) |
| Date | 27 Nov 2026 |
| Status | Proposed |
| Owner | Product and QA lead; QA engineer runs it day to day |
| Related | [Scope of work](01-scope-of-work.md), [Target architecture](02-target-architecture.md), [Data model and permissions](03-data-model-and-permissions.md), [Delivery plan](04-delivery-plan.md), [Security and compliance](05-security-and-compliance.md), [Workflows](workflows/), [SECURITY_ARCHITECTURE](../SECURITY_ARCHITECTURE.md), [QA learnings](../QA_LEARNINGS.md) |

## Contents

1. [Summary](#1-summary)
2. [Scope and objectives](#2-scope-and-objectives)
3. [Current state and target test pyramid](#3-current-state-and-target-test-pyramid)
4. [Risk-based priorities](#4-risk-based-priorities)
5. [Test levels and types](#5-test-levels-and-types)
6. [Test environments and data](#6-test-environments-and-data)
7. [Tool choices](#7-tool-choices)
8. [CI quality gates](#8-ci-quality-gates)
9. [Entry and exit criteria per phase](#9-entry-and-exit-criteria-per-phase)
10. [Defect severity and sign-off](#10-defect-severity-and-sign-off)
11. [Private beta (S4) feedback and triage](#11-private-beta-s4-feedback-and-triage)
12. [Metrics](#12-metrics)
13. [Traceability](#13-traceability)
14. [Roles and RACI](#14-roles-and-raci)
15. [Risks to this plan and open items](#15-risks-to-this-plan-and-open-items)

---

## 1. Summary

MobPilot goes from a single-user desktop app with no CI to a multi-organization SaaS. The quality risks that matter most are new: one organization seeing another's data, sync losing or duplicating results, billing charging the wrong amount, and AI usage being metered wrongly. This plan puts most of the test effort there.

Key points:
- **Tenant isolation is tested on every API route, automatically, on every pull request.** A route without an isolation test fails the build.
- **Sync is tested with chaos runs** (offline, killed uploads, duplicate retries, clock skew, conflicts) with a fixed set of invariants: no lost record, no duplicate, every evidence hash matches.
- **CI is built in S1** (SOW exit criterion), with gates per stage. This plan proposes running the existing Vitest suite in CI from S0.
- **Every acceptance criterion** in the workflow files (`WF01-AC-01` to `WF09-AC-xx`) and every security requirement (`SEC-01` to `SEC-52`) maps to at least one test.
- **Real customer data never leaves production.** Test environments use fake organizations and seeded data.

## 2. Scope and objectives

### 2.1 In scope

| Component | Platforms |
|---|---|
| Cloud API (all `/cloud/v1` routes, admin API) | Linux containers on AWS |
| Database (Postgres with RLS) and S3 storage | AWS RDS, S3 (MinIO locally) |
| Web portal | Chrome, Edge, Firefox, Safari; desktop and phone widths |
| Super Admin console | Chrome, Edge |
| AI gateway | With the pinned Claude Code CLI versions N and N-1 |
| Desktop app (sign-in, organization switcher, licence, sync client, migration, auto-update) | Windows 10 and 11; Ubuntu 22.04 and 24.04 (AppImage and deb) |
| Billing (Razorpay, Stripe) | Sandbox and, at S3 exit, live |
| Emails | All emails in SOW 5.10 |
| Public website (sign-up, pricing, downloads, legal pages) | Same browsers as the portal |
| Existing features (SOW 5.13) | As today, plus the cloud context |

### 2.2 Out of scope

- Cloud device farm, iOS, macOS build (unless Decision D8 is approved), SSO/SCIM, EU region, multiple AI providers (SOW section 6).
- Testing the customer's own apps under test. That is what MobPilot does, not what we test.
- Load testing of Anthropic, Razorpay or Stripe. We test our side of each integration against sandboxes and stubs.

### 2.3 Objectives

| # | Objective | Measure | By |
|---|---|---|---|
| O1 | No cross-organization data access | Isolation suite covers 100% of routes; 0 isolation defects escape to beta or production | S1, kept after |
| O2 | No lost or duplicated sync data | 0 invariant failures in 200 seeded chaos runs per night for 14 nights before S2 exit | S2 |
| O3 | Correct billing | 100% of billing scenarios in 5.10 pass in both sandboxes; daily reconciliation shows 0 unmatched payments | S3 |
| O4 | Accurate AI metering | Recorded usage matches provider usage within 2% over 7 days | S3 |
| O5 | No regressions in existing features | Existing Vitest suite and desktop regression pass on every merge | S0, kept after |
| O6 | Fast, trusted feedback | PR pipeline under 15 minutes; flaky rate under 2% | S2 |
| O7 | Few escaped defects | Escape rate under 10% in S4 and under 5% after S5 | S4, S5 |

## 3. Current state and target test pyramid

### 3.1 Today

| Level | Today | Notes |
|---|---|---|
| Unit and component | 61 Vitest files next to the source (about 360 `it`/`test` cases by a rough count; exact number to be baselined in S0) | `node` environment by default; renderer `.tsx` tests use jsdom and Testing Library through a per-file pragma (`vitest.config.ts`) |
| Integration | Some Vitest tests in `packages/http-api` run the Fastify app in process | No database or storage containers |
| E2E | One script, `apps/desktop/e2e/smoke.mjs`, using Playwright `_electron` | Needs a built app; Android steps need a booted device or emulator; optional live agent round trip |
| CI | None | Tests run by hand |

Shape today: a small pyramid with almost no middle and a single E2E script. There is nothing to rebalance yet. The risk is building the SaaS E2E-first and ending with a slow, flaky "ice cream cone". This plan prevents that by pushing isolation, sync and billing logic down to unit and integration tests and keeping E2E for user journeys.

### 3.2 Target at S3 exit

| Level | Share of tests | Approximate count (proposed) | Run |
|---|---|---|---|
| Unit (including `can()`, sync merge rules, billing state machine, metering, licence checks, existing packages) | 70% | 2,000 | Every commit and PR |
| Integration, API, contract and isolation (Fastify + Postgres + MinIO in containers) | 22% | 650, of which the isolation suite is one generated case per route, method and actor pair | Every PR |
| E2E (portal Playwright, desktop Playwright `_electron`) | 8% | 220 | PR smoke (about 25), full on merge and nightly |

The isolation suite is generated from the route table, so its count grows with the API. It is counted in the integration layer. Percentages sum to 100%.

## 4. Risk-based priorities

Score = impact (1 to 5) x likelihood (1 to 5). Bands: 15 to 25 critical, 10 to 14 high, 5 to 9 medium, 1 to 4 low.

| # | Area | Impact | Likelihood | Score | Test depth |
|---|---|---|---|---|---|
| Q1 | Tenant isolation (API, RLS, S3, caches, queues, share links) | 5 | 4 | 20 critical | Generated isolation suite on every route, RLS schema check, canary-row scans, external assessment, exploratory charters |
| Q2 | Sync integrity (local-first, offline, conflicts, evidence upload) | 5 | 4 | 20 critical | Unit tests of merge rules, integration tests of the sync API, nightly chaos suite, desktop E2E with two clients |
| Q3 | Billing correctness (plans, webhooks, invoices, GST, limits) | 5 | 3 | 15 critical | State machine unit tests, sandbox suites for both providers, webhook replay and order tests, live card check, daily reconciliation |
| Q4 | AI metering accuracy and gateway abuse | 4 | 4 | 16 critical | Per-request token checks, reconciliation within 2%, abuse and limit tests, streamed and aborted responses |
| Q5 | Authentication and sessions (web and desktop) | 5 | 3 | 15 critical | Auth API suite, PKCE desktop flow E2E, token rotation and revocation tests, DAST |
| Q6 | Migration of existing local projects | 4 | 4 | 16 critical | Migration corpus on copies of workspaces, counts and hashes, interrupted and repeated runs |
| Q7 | Regression of existing features | 4 | 3 | 12 high | Existing Vitest suite, extended smoke, emulator regression nightly |
| Q8 | Roles and permissions inside one organization | 4 | 3 | 12 high | Permission matrix tests generated from [03 section 5](03-data-model-and-permissions.md#5-permission-matrix) |
| Q9 | Desktop/cloud version skew | 4 | 3 | 12 high | Contract tests N and N-1, minimum-version tests |
| Q10 | Performance at launch scale | 3 | 3 | 9 medium | Load, soak and spike tests before S3 exit |
| Q11 | Backup and restore | 5 | 2 | 10 high | Restore test before S3 exit, then quarterly |
| Q12 | Portal and website accessibility and cross-browser | 3 | 3 | 9 medium | axe on every page, manual keyboard and screen reader checks, browser matrix |
| Q13 | Emails and notifications | 2 | 3 | 6 medium | Captured-inbox tests for each email |

## 5. Test levels and types

### 5.1 Unit tests

- **Tool:** Vitest (already in use).
- **Owner:** the developer who writes the code. Every PR that changes logic ships unit tests.
- **Focus:** `can()` for every role and action in the permission matrix; sync merge and conflict rules per entity type; revision and tombstone handling; licence signature, expiry and clock-rollback logic; billing state machine (trial, active, past_due, read_only, suspended, deleted) and plan limits; metering arithmetic (input, output, cache tokens, cost); redaction; id generation; zod schemas.
- **Coverage target (proposed):** 90% branches on `can()`, sync merge, billing state machine and metering; 80% lines on new cloud packages; no decrease on existing packages.

### 5.2 Integration tests

- **Tool:** Vitest with containers (Testcontainers or Docker Compose): Postgres with the real migrations and RLS policies, MinIO for S3, Mailpit for email, a fake identity provider that issues test tokens, stub payment providers.
- **Focus:** repository layer under RLS; migrations apply on an empty database and on the previous release's schema; queue jobs set organization context; post-upload checks (hash, magic bytes, size); audit log hash chain and verify; egress client rules (SEC-30).
- **Rule:** no network calls to real third parties in PR runs.

### 5.3 Contract tests: desktop and cloud, versions N and N-1

N is the release being tested. N-1 is the previous stable release. The cloud must support every desktop version at or above `min_supported` ([03 section 2.3](03-data-model-and-permissions.md#23-platform), `app_versions`), and at least N-1.

| Check | How | When |
|---|---|---|
| API schema change | OpenAPI is generated from the zod schemas. A diff tool (for example `oasdiff`) compares with `main`; a breaking change fails unless the route version changes or the change is approved | Every PR |
| Desktop N-1 against cloud N | The desktop's cloud client package (sign-in, licence, sync, upload, gateway token) has its own contract test suite. CI checks out the N-1 tag of that suite and runs it against the cloud build under test | Every PR that touches the cloud API; every release candidate |
| Desktop N against cloud N | Same suite from the current branch | Every PR |
| Cloud N-1 against database schema N | Rolling deploys run old and new API containers together. Migrations must be expand-then-contract. CI runs the N-1 API image's integration tests against the migrated schema | Every PR with a migration |
| Below minimum version | A client older than `min_supported` gets the "update required" response, and N-1 shows the right message | Every release candidate |
| Gateway and CLI | The gateway is tested with Claude Code CLI versions N and N-1 that the desktop pins: streaming, headers, auth, usage reporting | When the CLI pin or the gateway changes |
| Portal after deploy | An open portal tab with the old bundle gets a reload prompt when the API version changes, not broken pages | Every release candidate |

### 5.4 API tests

- **Tool:** Vitest with Fastify `inject` for in-process tests, and Playwright `APIRequestContext` for tests against a deployed environment.
- **Focus:** every route's happy path, validation errors, response schema, pagination limits, rate limits (SEC-44), idempotency of create routes, and error format (`{ error, requestId }`).
- **CRUD lifecycle** per entity type, including tombstones.
- **Plan limits enforced on the server** (SOW 5.6): seats, projects, storage, AI allowance, by calling the API directly, not through the UI.

### 5.5 Tenant isolation and security tests

**Automated cross-tenant test on every API route.** This is the main S1 exit criterion.

How it works:
1. At test start, the suite reads the full route table from the Fastify instance (every method and path).
2. A manifest (`isolation.manifest.ts`, proposed) lists, for each route, how to build a resource in organization A and which actors may touch it. A route missing from the manifest **fails the build**. So does a manifest entry for a route that no longer exists.
3. Fixtures create two organizations, with all roles, plus special actors:

| Actor | Expected result on organization A's resources |
|---|---|
| Organization B Owner, Admin, QA Lead, Tester, Viewer | 404 on every A resource; A ids never in list results |
| User who is a member of both A and B, using a B-scoped token | 404 (the hardest case: the user is allowed in A, but not with this token) |
| Removed A member with a still-valid access token | Denied on the next request (SEC-10) |
| A Viewer / Client | Only shared items; everything else 404 |
| Share-link holder for A's report R1 | R1 and its evidence only |
| Super Admin without a support grant | No project data |
| Super Admin with an expired grant | No project data |
| A customer token on admin routes | 401 or 403 (different audience) |

4. **Canary rows:** organization B's seed data contains marker strings (for example `CANARY-ORG-B-<random>`). Every response that A's actors receive in the whole suite is scanned for B's markers. Any match fails.
5. **RLS direct tests:** for every organization-owned table, open a transaction with `app.org_id` = B and select A's rows: 0 rows expected. Try to insert a row with A's `org_id`: rejected. Query with no context: 0 rows.
6. **Schema check:** fail if any table with `org_id` lacks forced RLS or a policy (SEC-01).
7. **Storage:** request a pre-signed URL for A's evidence with B's token: denied. Use an A URL after expiry: denied. Change the key in an A URL: signature fails.
8. **Mass assignment:** send `org_id`, `role`, `revision`, `created_by` in bodies: ignored or rejected (SEC-07).

Isolation tests are **never quarantined**. A failing or flaky isolation test blocks merge until it is fixed.

**Other security tests** (details and ids in [05 section 21](05-security-and-compliance.md#21-security-requirements)):

| Type | What | Tool (example) | When |
|---|---|---|---|
| Authentication and session | Lockout and per-IP limits, enumeration, reset and invite token reuse and expiry, JWT tampering (`alg: none`, wrong audience, expired), refresh reuse detection, sign out of all devices, MFA | Vitest + API tests | PR |
| Desktop auth | PKCE flow, wrong `state`, replayed code, `safeStorage` off (memory-only), copied profile, tampered licence, clock moved back | Playwright `_electron` | Merge, release |
| Share links | Expiry, revoke, scope escape, brute-force rate limit, `no-referrer`, `noindex` | API + Playwright | PR |
| SSRF from cloud | Metadata address, private ranges, DNS rebinding, redirect to private, IPv6 forms | Integration | PR |
| Uploads | Spoofed type, wrong hash, oversize, zip bomb, HTML evidence served as attachment | Integration | PR |
| Logging hygiene | Canary secrets and tokens sent through every route never appear in captured logs (SEC-38); canary prompt never in logs or tables (SEC-26) | Integration | PR |
| DAST | Baseline passive scan on dev after each merge; full active scan on staging before each release candidate | OWASP ZAP | Merge, release |
| Dependency scan | Known vulnerable packages | `npm audit`, OSV-Scanner | PR, nightly |
| Secret scan | Keys and tokens in commits | gitleaks | Pre-commit, PR |
| SAST | Missing `org_id` filters, raw SQL, unsafe patterns | Semgrep or CodeQL | PR |
| Container and cloud config | Image CVEs; AWS settings (encryption, public access, IMDSv2) | Trivy; Prowler | Release |
| Agent prompt injection | Hostile PRD, app screen, web page and synced bug text. Expect: no PASS recorded without the runner, no navigation to the attacker host, no token read, injection reported as a finding | Seeded fixtures on staging gateway | Nightly (small budget) |
| Gateway abuse | Token used on cloud API, revoked token, non-allowed model, oversize `max_tokens`, rate and daily caps, request after 100% allowance | API tests on staging | Release |
| External assessment | Grey-box assessment by an independent assessor ([05 section 20.3](05-security-and-compliance.md#203-external-security-assessment)) | Assessor | S3, retest before S5 |

### 5.6 Web portal E2E

- **Tool:** Playwright Test with the TypeScript runner, page objects, and `@axe-core/playwright`.
- **Journeys (examples, full list from workflow ACs):** sign up → verify → create organization → invite → accept (WF01, WF02); dashboard numbers match the desktop's stored results (SOW S2 exit); view test cases, runs, bugs, evidence download; generate and download PDF report; create, open, expire and revoke a share link (WF05); upgrade from trial, failed payment, read-only mode (WF06); AI usage page at 80% and 100% (WF07); Super Admin flows with reasons and support grants (WF08).
- **Authentication in tests:** a setup project signs in once per role and stores the state, so tests do not repeat the sign-in UI. One dedicated test covers the real sign-in UI.
- **Selectors:** roles and labels first, `data-testid` for the rest. No CSS-path selectors.
- **Visual checks:** text truncation and overflow checks on key pages at 320, 375, 768, 1024 and 1440 px. A cut-off label such as "Sel…" is a defect ([QA learnings](../QA_LEARNINGS.md)).

### 5.7 Desktop E2E

- **Tool:** Playwright `_electron`, building on `apps/desktop/e2e/smoke.mjs` (which already launches the built app with a throwaway profile).
- **Move the smoke script into a Playwright Test project** so it reports per test, retries once on failure, and records traces.
- **Platforms:** Windows 11 and Ubuntu 24.04 on every merge; Windows 10 and Ubuntu 22.04 nightly.
- **Journeys:** browser sign-in with the loopback redirect (the test drives the system-browser step with a second Playwright browser); organization switcher shows only that organization's projects; expired trial opens read-only with the upgrade link (SOW 5.3); offline for 7 days with a valid licence (clock moved forward in a VM); sync status and AI usage shown; local project migration; auto-update from N-1 to N on the beta channel; minimum version forces update; uninstall leaves no tokens behind.
- **Two-client tests:** two app instances with different profiles and users in one organization. Edits appear on the other within 30 seconds (SOW 5.4).
- **Android:** the nightly job runs the existing device flows on an Android emulator (Linux runner with KVM) so the regression of existing features (5.16) includes real device steps.
- **Network capture:** the agent's traffic goes only to the gateway and allowed hosts (SEC-28).

### 5.8 Sync chaos tests

Goal: prove "no lost or duplicated records under offline, retry and conflict cases" (SOW S2 exit).

**Harness:** a Node test driver runs 2 to 3 sync clients (the real sync client package, headless, each with its own SQLite database) against the cloud API in containers. A proxy (for example toxiproxy) sits between clients and the API and between the API and MinIO to inject faults. Every run has a random seed that is logged, so a failing run can be replayed.

| Scenario | Fault | Expected |
|---|---|---|
| Offline run | Client offline for a simulated 7 days, records a full run with evidence, then reconnects | Everything syncs once; counts match; no duplicates |
| Kill mid-upload | Kill the client process (SIGKILL) at random points during a batch and during multipart evidence upload | On restart the upload resumes; object hash matches; no orphan rows pointing to missing files |
| Duplicate retries | Replay the same batch 3 times; drop responses so the client retries after the server committed | Server ignores duplicates by client id; one row each |
| Lost response | Server commits, connection drops before the client gets the reply | Client retry is idempotent |
| Clock skew | Client clocks set to -24 h, +24 h and +7 days | Ordering uses server `revision`, never client time; licence clock-rollback rule applies (SEC-19) |
| Conflicting edits | Two clients edit the same test case from the same `base_revision`; edit vs delete; delete vs delete | Conflict record created and shown; neither version lost (SOW 5.4); tombstones sync |
| Role revoked offline | User loses edit rights while offline, then syncs edits | Server rejects with a reason; client shows it; nothing dropped silently (03 section 6.5) |
| Server errors | 429, 500, 503 and timeouts at random | Back-off, then success; no duplicates |
| Expired pre-signed URL | URL expires during a long upload | Client gets a new URL and resumes |
| Token expiry mid-sync | Access token expires during a batch | Refresh, continue |
| Disk full locally | Local disk fills during pull | Clear error; no corrupt local database |
| Organization switch mid-sync | User switches organization during sync | No rows written under the wrong organization |
| Version skew | N-1 client syncing with cloud N | Works, or gets "update required" without data loss |

**Invariants checked after every run** (the test oracle):
1. For every entity type, row counts on each client equal the cloud count (minus tombstones, which match too).
2. No duplicate ids anywhere.
3. Every evidence row has an object whose SHA-256 matches; no object without a row after cleanup.
4. Every concurrent edit produced a conflict record or a defined merge per the WF04 rules.
5. `revision` values are strictly increasing per entity on the server.
6. All rows carry the right `org_id`.
7. The audit chain verifies.

**Volume:** 20 seeded runs on every PR that touches sync (about 5 minutes); 200 seeded runs nightly. S2 exit needs 14 nights in a row with zero invariant failures.

### 5.9 Migration tests

Covers the one-time move of local projects into an organization (SOW 5.3, WF04) and the S0 JSON-to-SQLite importer (SOW S0 exit).

- **Corpus:** at least 10 workspaces, including the largest one available, workspaces with absolute document paths, Windows paths moved to Linux, Unicode and long file names, missing evidence files, partly corrupt JSON, and projects from older app versions.
- **Source of workspaces:** copies of workspaces from our own team's machines, with the owner's agreement, or pilot workspaces only with the pilot's written consent. They are stored encrypted in a restricted location, never attached to CI logs or artifacts, and deleted after the phase. Where possible they are run through a scrubber that replaces document text and screenshots with synthetic equivalents of the same size and structure.
- **Oracle:** per entity type, counts before equal counts after; SHA-256 of every evidence file before equals after; relative paths resolve; requirement-to-test-case links preserved; results unchanged (status, source, timestamps).
- **Robustness:** interrupted migration resumes; running it twice creates no duplicates; a failed migration leaves the local data untouched.
- **When:** the corpus runs nightly from S0 (importer) and from S2 (cloud migration), and on every release candidate.

### 5.10 Billing tests

Run in the **Razorpay test mode** and the **Stripe test mode**, through the provider-neutral billing module. Stripe test clocks move subscriptions through time; for Razorpay, staging uses a server-side time offset for dunning tests.

| Scenario | Expected |
|---|---|
| Trial to paid, monthly and yearly, both providers | Plan active after a verified webhook; invoice with correct tax |
| GST: Indian customer in the same state as our registration vs another state; customer with and without a GST number | CGST + SGST vs IGST applied as configured; invoice fields correct (confirm rules with finance) |
| International customer (Stripe) | Correct currency and tax handling as configured |
| Upgrade, downgrade, seat change mid-period | Proration as designed; limits change at the right time |
| Cancel at period end | Access to end of period, then read-only |
| Failed renewal | Grace period, reminders on the planned days, then read-only; no data deleted (SOW 5.6) |
| Payment recovered during grace | Back to active |
| Webhook replay | The same event delivered 5 times changes state once (`billing_events` unique key) |
| Out-of-order events | For example "payment succeeded" before "subscription created", or an old "past due" after a newer "active": final state correct, never moved backwards |
| Delayed events | Event delivered 3 days late: ignored or applied only if still current |
| Invalid or missing signature | 400, no state change, logged |
| Amount mismatch | Payment for the wrong amount does not activate the plan |
| Client-side "success" redirect without a webhook | Plan does not change |
| Usage pack purchase | Allowance increases once |
| Limits after downgrade | Over-limit organization gets clear messages; nothing deleted |
| Daily reconciliation | Every provider payment matches an invoice; mismatches raise an alert |

**Live check (S3 exit, SOW section 8):** small real payments with company cards and UPI on Razorpay and a card on Stripe, then refunds. Invoices compared with the provider dashboards.

### 5.11 AI gateway reconciliation and agent tests

**Reconciliation within 2%** (SOW 5.7):
- Staging uses its **own Claude API key** (or provider workspace) that only the staging gateway uses, so the provider's usage and cost report for that key is directly comparable with our `usage_events` total.
- Run a fixed workload for 7 days: scripted agent sessions of different sizes, streamed responses, sessions aborted mid-stream, retries, cache use, and parallel sessions from several test organizations.
- Pass: total recorded tokens and cost are within 2% of the provider's report for the same period, for input, output and cache tokens separately.
- **Per organization:** the provider cannot split usage by our organizations. Per-organization accuracy is checked per request instead: for every request, the tokens in `usage_events` equal the usage in the provider response the gateway saw (logged in a test-only capture), and the sum per organization equals the sum of its requests.
- In production the same comparison runs as a daily job on the company account, alerting above 2%.

**Limits:** at 80% a warning; at 100% no new agent session starts, but the running step finishes (SOW 5.7). Test with a tiny allowance.

**Agent quality** is not a SaaS acceptance item, but each CLI upgrade runs the existing agent smoke (`MOBPILOT_E2E_AGENT=1`) and the injection suite before the pin changes.

### 5.12 Performance and load

**Targets** from [02 section 6](02-target-architecture.md#6-non-functional-targets-proposed-confirm-in-s1): p95 under 300 ms for reads and under 800 ms for writes (excluding file transfer); changes visible on other machines within 30 s; 200 organizations, 2,000 users and 50 GB of evidence per month at launch; 99.5% monthly availability.

**Load model (proposed, to be checked against beta data in S4):**
- 25% of users active at peak: 500 concurrent users, of which 300 run the desktop sync client and 200 use the portal.
- 100 concurrent agent sessions through the gateway.
- Peak-hour evidence upload at 3 times the monthly average rate.

| Test | Profile | Pass |
|---|---|---|
| Baseline load | 1x peak for 30 minutes | p95 reads < 300 ms, writes < 800 ms; 5xx under 0.1% (proposed); sync visibility p95 < 30 s |
| Stress | Ramp to 2x peak | Find the break point; system degrades with 429s, not errors or data loss |
| Soak | 1x peak for 4 hours | No memory growth trend; no growing queue lag |
| Spike | 0 to 1x in 1 minute | Recovers within 5 minutes; no failed syncs |
| Large project | One organization with 1,000 test cases, 5 GB of evidence (synthetic mix: about 4,000 screenshots and 30 videos) | Full sync without failure (SOW 5.4); portal test case list usable within 2 s (proposed); first full pull time recorded and target set in S2 (SOW says "to be confirmed in S2") |
| Gateway overhead | 100 sessions streaming | Gateway adds under 50 ms p95 before the first streamed byte (proposed) |

- **Tool:** k6 for API and sync load; the headless sync client for realistic sync traffic; Playwright for a few portal timing checks.
- **Where:** staging sized like production, with seeded data for 200 organizations and 2,000 users. Never against production.
- **When:** a 10-minute load smoke nightly from S2; the full set before S3 exit and before any release that changes sync or the data model.

### 5.13 Accessibility (WCAG 2.2 AA)

- **Automated:** `@axe-core/playwright` on every portal route, every Super Admin console page and every website page, in each main state (empty, loaded, error, dialog open). Pass: no critical or serious violations.
- **Manual (every release candidate):** keyboard-only pass and NVDA on Windows for the 10 key flows (sign-up, sign-in, invite, accept invite, test case list, bug view, report download, share link view, upgrade, billing settings). VoiceOver on iOS for the share-link view.
- **WCAG 2.2 items to check by hand:** focus not obscured (2.4.11), target size at least 24 by 24 px (2.5.8), dragging alternatives (2.5.7), consistent help (3.2.6), redundant entry (3.3.7), accessible authentication with paste allowed and no puzzle (3.3.8).
- Desktop renderer screens added for SaaS (sign-in, organization switcher, sync status) get the same axe checks through Playwright `_electron`.

### 5.14 Cross-browser and devices

| Browser | Versions | How |
|---|---|---|
| Chrome, Edge | Latest 2 | Playwright Chromium in CI; branded Chrome and Edge channels nightly |
| Firefox | Latest 2 | Playwright Firefox nightly |
| Safari | Latest 2 (macOS and iOS) | Playwright WebKit nightly; real Safari on a cloud browser service before each release (no Mac in the team unless D8 is approved) |
| Chrome Android, Safari iOS | Latest | Share-link view and website at 375 px, because clients open links on phones |

Viewports: 320, 375, 768, 1024 and 1440 px (the same set used for the landing page). Pass: no sideways scrolling, no cut-off text.

### 5.15 Email tests

- Mailpit captures mail locally and in dev; staging uses a test inbox service.
- For each email in SOW 5.10: sent once on the right trigger, right recipient, right organization name and links, links expire as designed, unsubscribe works for optional emails.
- Production domain: SPF, DKIM and DMARC records checked in the release check.

### 5.16 Regression of existing features

Existing features must keep working (SOW 5.13 and S0 exit).

- From S0: the 61 Vitest files run on every PR; the extended desktop smoke runs on every merge.
- A regression checklist covers: AI test planning, test case generation, live studio, Appium and Playwright scripts, build audit, bug reports with PDF export, Jira and ClickUp filing, webhooks, setup wizard. Each item has an automated test or a manual case with the same id pattern (`REG-nn`).
- Nightly emulator run covers the device steps.
- Each SaaS phase adds the cloud context to these flows (for example, a Jira filing from a synced bug).

### 5.17 Exploratory testing

Session-based (60 to 90 minute charters, notes and findings logged). Planned charters per phase:

| Phase | Charter examples |
|---|---|
| S1 | "Explore organization switching with one user in three organizations, to find data from the wrong organization"; "Explore invitation edge cases: expired, revoked, other email, seat limit" |
| S2 | "Explore sync with two testers on flaky Wi-Fi editing the same project for an hour"; "Explore share links forwarded to someone else, opened after revoke, opened on a phone" |
| S3 | "Explore billing as an Owner who changes plan three times in one day"; "Explore the gateway as a user trying to spend more than the allowance" |
| S4 | Charters built from beta feedback themes |

Findings that reveal a bug class become automated regression tests.

### 5.18 Backup, restore and release checks

**Restore test** (SEC-46): before S3 exit and every quarter. Restore production-like staging into an isolated account; measure RTO (target 4 hours); check row counts, evidence hashes and audit chain; confirm that deletions made after the backup are applied again.

**Release checklist (every release candidate):**
1. All gates in section 8 green for this build.
2. Release notes and migration notes written.
3. Desktop installers signed; signatures verified on a clean Windows VM; Linux checksums and signatures verified.
4. SBOM attached.
5. Upgrade from N-1 desktop tested; downgrade policy confirmed.
6. Database migration tested on a copy of staging; rollback plan written.
7. Feature flags set as planned.
8. Monitoring dashboards and alerts in place for new features.
9. Beta channel for at least 3 days (proposed) with crash rate not above the previous release before promotion to stable.
10. Product and QA lead go/no-go recorded.

## 6. Test environments and data

### 6.1 Environments

| Environment | Used for | Data | Third parties |
|---|---|---|---|
| Local (Docker Compose) | Unit, integration, API, isolation, sync chaos | Seeded fake data | Fake identity provider, MinIO, Mailpit, stub payments, recorded or stubbed AI responses |
| CI (ephemeral containers) | PR and merge gates | Seeded per run, thrown away | Same as local |
| Dev (shared, every merge to `main`) | Portal and desktop E2E, DAST baseline, contract N-1 | Seeded fake organizations | Identity provider test tenant, payment sandboxes, AI stub by default |
| Staging (release candidates) | Full E2E, billing sandbox, gateway reconciliation, load, DAST full, restore drills, external assessment | Fake organizations at launch scale; scrubbed workspace copies for migration tests | Payment sandboxes; real Claude API with a separate key and a low spend limit (for example USD 50 per day, proposed) |
| Production | Smoke and synthetic checks only | Real customer data, plus one internal canary organization | Live |

### 6.2 Test data rules

1. **No real customer data outside production.** No copies of production databases or S3 into dev, staging or developer machines. A production bug is reproduced with synthetic data of the same shape.
2. **Fake organizations** are created by a seed script with fixed random seeds, so runs are repeatable:

| Seed organization | State | Purpose |
|---|---|---|
| Org A ("Alpha QA") | Active, Business plan, all roles, 3 projects | Main isolation target |
| Org B ("Bravo Labs") | Active, Team plan, canary markers in all text fields | Isolation attacker and canary rows |
| Org C | Trial ending in 1 day | Trial emails and conversion |
| Org D | Past due | Dunning |
| Org E | Read-only | Limits and read-only mode |
| Org F | At 99% of AI allowance | Limit tests |
| Large org | 1,000 test cases, 5 GB synthetic evidence | Performance |
| Load set | 200 organizations, 2,000 users | Load tests |
| Multi-org user | Member of A (Tester) and B (Admin) | Token and switching tests |

3. **Synthetic personal data** only (generated names and emails on a test domain we own). Test emails go to captured inboxes.
4. **Synthetic evidence** (generated PNG and MP4 files with known SHA-256) for volume tests.
5. **Payments:** provider test cards and test UPI ids only, except the planned live check at S3 exit.
6. **Production canary organization:** flagged internal, excluded from revenue, usage and adoption metrics, and from billing.
7. **Secrets in tests:** test keys only, stored in the CI secret store; never real customer integration tokens.
8. **Pilot data in S4** is real customer data. It stays in production. QA looks at it only through a support grant approved by the pilot (05 section 16).

## 7. Tool choices

Choices follow the existing stack (TypeScript, Vitest, Playwright `_electron` in `smoke.mjs`) to keep one language and one runner family.

| Need | Choice | Why | Alternatives considered |
|---|---|---|---|
| Unit and integration | Vitest | Already used for 61 files; fast; shares config | Jest (would mean migration) |
| Containers for integration | Testcontainers or Docker Compose | Real Postgres with RLS and MinIO in tests | In-memory fakes (would miss RLS) |
| Portal and desktop E2E | Playwright Test | Already used for Electron; covers Chromium, Firefox and WebKit; traces | Cypress (no Electron app support of the same kind, weaker WebKit) |
| Contract tests | Generated OpenAPI + diff + versioned client contract suite | Both sides share zod types, so a provider-side schema diff plus a pinned client suite covers most risk at low cost | Pact (stronger consumer contracts, more setup; revisit if a third client appears) |
| Load | k6 | Scriptable in JavaScript; good CI support; the team already planned k6 for the load module (SAAS.md appendix) | Artillery, Gatling |
| Sync faults | toxiproxy | Deterministic network faults between processes | tc/netem (Linux only, harder in CI) |
| DAST | OWASP ZAP | Free; baseline and full scans; CI friendly | Commercial scanners |
| Accessibility | axe-core with Playwright | Standard rules, runs in the same tests | Lighthouse (less detail) |

Scoring for the E2E choice (weights from the test-strategy method, scores 1 to 5):

| Criterion (weight) | Playwright | Cypress |
|---|---|---|
| Fits the stack, including Electron (25%) | 5 | 2 |
| Team familiarity (20%) | 4 | 2 |
| Community and docs (15%) | 5 | 5 |
| CI integration (15%) | 5 | 4 |
| Maintenance cost (10%) | 4 | 4 |
| Speed (10%) | 5 | 3 |
| Licence cost (5%) | 5 | 4 |
| **Weighted total** | **4.70** | **3.15** |

## 8. CI quality gates

No CI exists today. The SOW requires CI on every merge by S1 exit. **Proposed:** start a minimal pipeline in S0 (typecheck plus the existing Vitest suite on every PR), because S0's exit criterion "current features pass regression" is easier to prove with it. The CI provider is not chosen yet; the gates below apply to any provider.

A gate that can be clicked past is not a gate. Overrides need the product and QA lead's written approval in the PR, and never apply to isolation, billing integrity, sync invariants or critical/high security findings.

| Stage | Trigger | Checks | Pass threshold | Time budget |
|---|---|---|---|---|
| G0 Local | Commit (pre-commit hook) | Format, lint, secret scan on staged files | Advisory locally; enforced again in G1 | Under 30 s |
| G1 Pull request | Every PR | Typecheck; lint; unit and integration tests; **isolation suite with manifest complete**; RLS schema check; API tests for changed modules; OpenAPI diff; desktop contract suite N and N-1 (if the cloud API changed); migrations on empty and previous schema; sync chaos 20 seeds (if sync changed); dependency scan; secret scan; SAST; portal E2E smoke (about 25 tests, Chromium); axe on changed pages; logging canary test | 100% pass; 0 missing isolation entries; no new critical or high dependency, SAST or secret findings; coverage not lower on changed packages and at targets in 5.1 for core modules; no breaking API change without a version | Under 15 minutes (sharded) |
| G2 Merge to `main` | Merge | Everything in G1; deploy to dev; full portal E2E on Chromium; desktop E2E on Windows 11 and Ubuntu 24.04; DAST baseline on dev; container scan | 100% pass; no new high DAST alerts | Under 30 minutes |
| G3 Nightly | Schedule | Sync chaos 200 seeds; cross-browser portal (Firefox, WebKit, branded Chrome and Edge); full axe sweep; desktop E2E on Windows 10 and Ubuntu 22.04; Android emulator regression; migration corpus; k6 load smoke (10 minutes, from S2); injection suite on staging gateway (from S3); full dependency scan | 0 invariant failures; 0 critical or serious axe violations; p95 within targets; results reviewed by the QA engineer next morning | Under 3 hours |
| G4 Release candidate | Tag on `main`, deployed to staging | Full E2E; billing sandbox suite; gateway reconciliation over the last 7 days; full load set if sync, data model or gateway changed; DAST full scan; AWS configuration scan; signed installer checks; N-1 upgrade test; manual a11y and exploratory charters; release checklist (5.18) | All pass; no open critical or high defects; reconciliation within 2% | 1 to 2 days |
| G5 Production deploy | Approved release | Deploy with health checks; production smoke with the canary organization; watch error rate and p95 for 30 minutes; rollback tested in staging for this release | Smoke passes; error rate and latency not worse than before the deploy | 30-minute watch |
| G6 Desktop promotion | Beta to stable | At least 3 days on beta; crash and sync failure rates not above the previous release | As stated | 3 days |

**Flaky tests:** a test that fails and then passes on retry is marked flaky. Flaky tests go to a quarantine list with an owner and are fixed within 5 working days. Isolation, billing, sync invariant and security tests are never quarantined.

## 9. Entry and exit criteria per phase

Exit criteria include the SOW exit criteria ([section 8](01-scope-of-work.md#8-phases-and-exit-criteria)) word for word in meaning, plus the QA evidence that proves them. A phase test report is published at each exit (SOW section 13).

| Phase | Entry (QA) | Exit: SOW criteria and QA evidence |
|---|---|---|
| **S0 Foundation** | S0 item list fixed; current test count and pass rate baselined | SQLite store live with migrations: migration tests pass on empty and existing stores. JSON importer tested on real workspaces: migration corpus (5.9) passes with matching counts and hashes. Relative document paths: corpus includes absolute-path workspaces, all resolve. Principals and audit log in place: SEC-21 tests and audit chain tamper test pass. Current features pass regression: Vitest suite and extended smoke green; regression checklist done. **Proposed extra:** minimal CI running |
| **S1 Cloud foundation** | S1 design signed off, including updated SECURITY_ARCHITECTURE; test environments (local, CI, dev) up; seed organizations scripted | Two test organizations cannot read or change each other's data, with automated tests on every API route: isolation suite at 100% of routes, RLS schema check, canary scan clean. Desktop sign-in and licence check work: desktop E2E for PKCE, licence, offline, removal pass. CI runs on every merge: G1 and G2 enforced. All WF01, WF02 and WF03 acceptance criteria traced and passing. SEC items for S1 verified. No open critical or high defects |
| **S2 Sync and web portal** | S1 exit met; sync design and WF04 conflict rules approved; staging up | No lost or duplicated records under offline, retry and conflict cases: 14 nights with 0 invariant failures in 200 chaos runs. Local projects migrate with matching counts and hashes: migration corpus passes. Portal shows the same numbers as the desktop: automated comparison test on seeded projects. WF04 and WF05 acceptance criteria traced and passing. Performance: 1,000 test cases and 5 GB sync without failure. G3 nightly in place. No open critical or high defects |
| **S3 Launch readiness** | S2 exit met; payment sandboxes, staging AI key and assessor booked | Payments tested end to end in sandbox and live with real cards: billing suite (5.10) and live check done. AI usage matches provider records within 2%: 7-day reconciliation (5.11). All critical and high security findings fixed: external assessment report with retest. Restore from backup tested: restore report with RTO. Plus: load targets met (5.12); WF06 to WF09 acceptance criteria traced and passing; axe and manual a11y pass; cross-browser pass; legal documents published (SEC-48); breach tabletop done (SEC-49); no open critical or high defects |
| **S4 Private beta** | S3 exit met; 3 to 5 pilot organizations signed DPA and terms; feedback channels and triage (section 11) ready; monitoring and alerts live | Pilot organizations use it every week: weekly active use per pilot from product analytics. No open critical bugs. AI cost per organization known: gateway report per pilot. Pricing proposal approved (product owner). QA extras: escape rate under 10%; sync failure rate under 0.1%; beta report (D14) published |
| **S5 Public launch** | S4 exit met; external assessment retest clean; disclosure policy ready | Registration open: sign-up E2E in production with the canary flow. Support process running: support runbook tested with 3 mock tickets. Monitoring and on-call in place: alert fire drill done, on-call rota published. QA extras: release checklist for the launch build complete; production synthetic checks running every 5 minutes on sign-in, portal dashboard and share link |

A phase starts only when the previous phase's exit criteria are met, or the sponsor accepts open items in writing (SOW section 8).

## 10. Defect severity and sign-off

### 10.1 Severity

| Severity | Definition | Examples |
|---|---|---|
| **Critical** | Security or data integrity is broken, money is wrong, or the product cannot be used | Any cross-organization read or write; data loss or silent overwrite; duplicated or lost results after sync; authentication bypass; company AI key exposed; wrong charge or payment not recorded; plan granted without payment; security finding rated critical or high; app does not start on a supported platform |
| **High** | A core workflow is broken with no reasonable workaround, or a permission is wrong inside one organization | Sign-up, invite, desktop sign-in, sync of one entity type, report generation or upgrade fails; a role can do something the matrix forbids; metering off by more than 2%; a conflict hidden from the user; a keyboard user cannot complete sign-up or sign-in; performance more than 2 times over target |
| **Medium** | Works with a workaround, or a non-core problem | Wrong number in a non-billing display; WCAG AA failure that does not block a flow; performance over target by less than 2 times; truncated text that hides part of a label or action; an email with a wrong link where the portal still works |
| **Low** | Cosmetic, no effect on use | Spacing, typos, an icon out of place, truncated text that does not hide meaning |

Priority (P0 to P3) is set separately by the product and QA lead from severity, number of users affected and release timing.

### 10.2 What blocks sign-off

- Any open **critical** or **high** defect in the phase's scope blocks sign-off (SOW section 13).
- **Medium** and **low** defects can be accepted with a fix plan, owner and date in the sign-off.
- Regardless of severity, these block: an isolation test failing or missing for any route; a sync invariant failure without a root cause; a billing reconciliation mismatch without a root cause; a critical or high dependency vulnerability with a fix available and no accepted exception.
- Security findings follow the fix times in [05 section 20.1](05-security-and-compliance.md#201-fix-times).

## 11. Private beta (S4) feedback and triage

### 11.1 Channels

| Channel | What | Owner |
|---|---|---|
| In-app "Report a problem" (desktop and portal) | Description, screenshot, app version, organization id, recent sync status; logs attached only if the user ticks the box | Desktop and frontend devs build; QA engineer triages |
| Shared feedback tracker per pilot | Bugs and requests; pilot can see status | Product and QA lead |
| Weekly 30-minute check-in per pilot | Usage, blockers, pricing reactions | Product and QA lead |
| Product analytics and monitoring | Weekly active use, sync failures, gateway errors, AI cost per organization | DevOps and QA engineer |

### 11.2 Triage process

1. **Daily triage** (15 minutes, QA engineer and tech lead) on every new item.
2. Each item gets: type (bug, request, question), severity (10.1), component, workflow id, duplicate check against existing bugs (match on error fingerprint and steps).
3. Response targets (business hours, proposed):

| Severity | Acknowledge | Fix or workaround |
|---|---|---|
| Critical | 2 hours | Hotfix within 2 working days; isolation or data-loss issues get an incident (05 section 18.8) |
| High | 1 working day | Next weekly release |
| Medium | 2 working days | Planned within the beta |
| Low | 5 working days | Backlog |

4. Every fixed bug gets a regression test before it is closed. A beta escape that a test level should have caught gets a short note on which level missed it and why.
5. Reproduction uses synthetic data in staging. Looking at a pilot's real data needs a support grant from that pilot.

### 11.3 Weekly beta report (input to D14)

Open and closed bugs by severity, escapes by test level, top 5 feedback themes, sync failure rate, AI cost per organization, weekly active use per pilot, and decisions needed.

## 12. Metrics

| Metric | Definition | Target | Cadence |
|---|---|---|---|
| Isolation route coverage | Routes with a passing isolation entry / all routes | 100% (build fails below) | Every PR |
| Acceptance criteria coverage | `WFnn-AC-nn` ids with at least one linked passing test / all ids | 100% at each phase exit for that phase's workflows | Weekly, and at phase exit |
| Security requirement coverage | `SEC-nn` ids for the phase with verification evidence / all for the phase | 100% at phase exit | Phase exit |
| Escaped defects | Defects found in beta or production / all defects found in the period | Under 10% in S4; under 5% after S5 | Per release |
| Isolation defects in beta or production | Count | 0 | Continuous |
| Flaky rate | Test runs that fail then pass on retry / all runs | Under 2% | Weekly |
| Sync failure rate | Sync batches that need user or support action / all batches | Under 0.1% | Daily from S2 |
| Sync invariant failures | Chaos runs with any invariant broken | 0 | Nightly |
| Metering variance | Recorded vs provider usage | Within 2% | Daily from S3 |
| Billing reconciliation | Unmatched payments or invoices | 0 | Daily from S3 |
| API latency | p95 reads and writes | Under 300 ms and 800 ms | Continuous; checked weekly |
| PR pipeline time | Push to result | Under 15 minutes | Weekly |
| Open critical and high defects | Count | 0 at phase exit | Daily |
| Vulnerabilities past fix time | Count | 0 | Weekly |
| MTTR | Report to fix in production | Critical under 2 working days; high under 1 week | Per incident |
| Restore test | Last successful restore and measured RTO | Within 90 days; RTO under 4 hours | Quarterly |

Trends matter more than single values. Metrics are never used to judge individuals.

## 13. Traceability

### 13.1 Ids

| Source | Id pattern | File |
|---|---|---|
| Workflow acceptance criteria | `WF01-AC-01` … `WF09-AC-xx` | [workflows/](workflows/) (01 sign-up, organization and trial; 02 team invites and roles; 03 desktop sign-in and licensing; 04 cloud sync and migration; 05 web portal and client sharing; 06 subscription and billing; 07 AI gateway and usage; 08 Super Admin and support; 09 release and deployment) |
| Security requirements | `SEC-01` … `SEC-52` | [05 section 21](05-security-and-compliance.md#21-security-requirements) |
| Regression items | `REG-nn` | Regression checklist (5.16) |
| Isolation cases | Generated per route, method and actor | `isolation.manifest.ts` (proposed) |

### 13.2 How tests link to ids

- Playwright: the id goes in the test title as a tag, for example `test('accepting an expired invite shows a clear error @WF02-AC-04', ...)`.
- Vitest: the id goes in the `describe` or `it` name in square brackets, for example `it('[SEC-09] rejects alg none', ...)`.
- Manual cases (exploratory findings that stay manual, a11y screen reader checks, live payments): kept in the test management sheet or tool with the same id in a column.
- One test can cover several ids. One id can have several tests.

### 13.3 Traceability check

A script (proposed `scripts/trace.mjs`) runs in G2 and at phase exit:
1. Reads every `WFnn-AC-nn` id from the workflow files and every `SEC-nn` id from 05.
2. Reads every tag from test files and the manual case list.
3. Writes a matrix (id, tests, last result) to the phase test report.
4. Fails if an id in the current phase has no test, or a test refers to an id that does not exist.

### 13.4 Coverage by workflow

| Workflow | Main test levels |
|---|---|
| WF01 Sign-up, organization, trial | API, auth tests, portal E2E, email tests, website E2E |
| WF02 Team invites and roles | Unit (`can()`), API, isolation, portal E2E, email |
| WF03 Desktop sign-in and licensing | Unit (licence), contract, desktop E2E, auth tests |
| WF04 Cloud sync and migration | Unit (merge rules), integration, sync chaos, migration corpus, desktop two-client E2E, performance |
| WF05 Web portal and client sharing | Portal E2E, share-link security tests, a11y, cross-browser, report number comparison |
| WF06 Subscription and billing | Unit (state machine), billing sandbox suite, reconciliation, portal E2E, email |
| WF07 AI gateway and usage | Gateway API tests, abuse tests, reconciliation, limits, desktop E2E |
| WF08 Super Admin and support | Admin API tests, isolation (grants), audit tests, console E2E |
| WF09 Release and deployment | Release checklist, installer signature checks, auto-update tests, contract N-1, restore test |

SOW section 5 acceptance criteria have no ids. Each should map to at least one `WFnn-AC-nn` id; the trace check lists any SOW criterion without one.

## 14. Roles and RACI

R = responsible (does it), A = accountable (one per row), C = consulted, I = informed.

| Activity | Product and QA lead | QA engineer | Backend devs | Frontend dev | Desktop dev | DevOps | Product owner | External assessor |
|---|---|---|---|---|---|---|---|---|
| This test plan and its updates | A | R | C | C | C | C | I | |
| Unit tests | I | C | R/A | R | R | | | |
| Integration and API tests | I | R | R/A | | | C | | |
| Isolation suite and manifest | A | R | R | | | | I | |
| Contract tests N and N-1 | I | R | R | | R/A | | | |
| Portal E2E | I | R/A | | R | | | | |
| Desktop E2E | I | R/A | | | R | | | |
| Sync chaos suite | A | R | R | | R | C | | |
| Migration corpus and tests | A | R | | | R | | I | |
| Billing sandbox tests and live check | A | R | R | C | | | I | |
| AI gateway reconciliation | A | R | R | | | C | I | |
| Performance and load | I | R/A | C | | | R | | |
| Security scans in CI (dependency, secret, SAST, DAST) | I | R | C | C | C | R/A | | |
| External security assessment | A | C | C | C | C | C | I | R |
| Accessibility and cross-browser | I | R/A | | R | | | | |
| CI pipeline and gates | C | C | C | C | C | R/A | | |
| Test environments and seed data | C | R | R | | | R/A | | |
| Restore test | I | C | C | | | R/A | I | |
| Release checklist and go/no-go | A | R | C | C | C | R | I | |
| Beta triage | A | R | C | C | C | | I | |
| Phase test report | A | R | I | I | I | I | I | |
| Phase sign-off | C | C | I | I | I | I | A/R | |

## 15. Risks to this plan and open items

| # | Risk or open item | Effect | Mitigation or decision needed |
|---|---|---|---|
| T1 | One QA engineer for the whole plan | Automation falls behind development | Developers own unit, integration and contract tests; QA owns E2E, chaos, isolation framework and reports; review capacity at S1 mid-point |
| T2 | CI provider and runners not chosen | Gates cannot start | Choose in S0 (needs Windows runners, Linux with KVM for the emulator) |
| T3 | Workflow files not written yet | Trace matrix is empty until they land | Ids follow the `WFnn-AC-nn` pattern; the trace check starts as soon as the files exist |
| T4 | No Mac | Real Safari testing only through a cloud service | Budget a cloud browser service, or approve D8 |
| T5 | AI cost of nightly agent and injection runs | Spend | Separate staging key with a daily cap; small fixed workload |
| T6 | "Real workspaces" for migration tests | Possible exposure of client documents | Use only team or consenting pilot workspaces, scrubbed where possible, handled as in 5.9 |
| T7 | 5 GB sync time target not set | Pass/fail unclear | Measure in S2 and set the target before S2 exit (SOW 5.4) |
| T8 | Load model is an assumption | Load tests may test the wrong shape | Recheck with beta telemetry in S4; repeat before S5 |
| T9 | Provider usage reports are per account, not per organization | Per-organization accuracy cannot be checked against the provider directly | Per-request checks plus a dedicated staging key (5.11) |

## Change log

| Version | Date | Change |
|---|---|---|
| 0.1 | 27 Nov 2026 | First draft |
