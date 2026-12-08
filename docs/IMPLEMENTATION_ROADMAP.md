# MobPilot V2 — Implementation Roadmap

Status: **Phase 0 done · Phase 1: 1.0 done, 1.1 done (multipart deferred), next 1.2 database** · Last updated: 2026-11-06

This is the working checklist. Update it in the same commit as the work, so the next session knows where to resume.
Legend: `[ ]` not started · `[~]` in progress · `[x]` done **with test evidence** (link the test file or command) ·
`[!]` blocked (reason given).

Sizes: S ≈ ≤ 1 day, M ≈ 2–4 days, L ≈ 1–2 weeks of focused work. These are rough guides, not commitments.

---

## Decisions needed before Phase 1

| # | Decision | Outcome (approved 2026-11-06) |
|---|---|---|
| D1 | SQLite driver ([DATABASE_DESIGN §3](DATABASE_DESIGN.md)) | **Upgrade Electron** to a Node ≥ 22.13 line and use built-in `node:sqlite`; fall back to `better-sqlite3` only if the spike fails |
| D2 | Commit the current uncommitted "dual app + web panel" work first | **Yes**, as its own commit on `tushar` |
| D3 | iOS hardware | **No Mac available.** Build the Mac agent + iOS bridge with contract tests against a mocked agent; iOS acceptance = "infrastructure validation pending" |
| D4 | `update_test_case` can no longer set PASS; manual results need evidence | **Approved** |
| — | Phase 1 order | **Approved: 1.0 + 1.1 first**, then 1.2 database |

## Dependencies to add (for approval)

| Phase | Package | Where | Why | Native? |
|---|---|---|---|---|
| 1 | `@fastify/multipart` | http-api | streaming uploads with byte limits | no |
| 1 | (none for pino — bundled with Fastify) | http-api | structured logging | no |
| 1 | Electron upgrade **or** `better-sqlite3` (D1) | desktop/store | SQLite | D1 |
| 2 | `ajv` (+ `ajv-formats`) | api-runner | JSON Schema validation | no |
| 2 | `pixelmatch` | visual | pixel diff (PNG codec reused from `annotate.ts`) | no |
| 2 | `@axe-core/playwright` | desktop runtime | accessibility scans | no |
| 2 | Firefox + WebKit browser downloads (~250 MB) | runtime (doctor-installed, optional) | cross-browser | n/a |
| 2 | `appium-xcuitest-driver` | mac-agent only | iOS | no (Mac side) |
| 2 (opt.) | `tesseract.js` | visual | OCR fallback; off by default | no (WASM) |
| 4 | `croner` | http-api | cron parsing for schedules | no |

## Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Electron major upgrade breaks something (D1-A) | App regressions | Upgrade in its own step with the full test suite + e2e smoke + manual Studio check; keep the `Db` interface so B is a drop-in |
| `node:sqlite` is still "release candidate" in Node 22 | API changes | Thin adapter; pin Electron version |
| Scope is very large | Half-finished features | Phase 1 increments each ship usable value behind the existing UI; nothing is marked done without tests |
| Specialist processes raise LLM cost and latency | Slower sessions | Deterministic services do the heavy lifting; concurrency limits; V1 single-agent fallback setting |
| iOS can't be validated on this Windows machine | iOS unverified | Report as "infrastructure validation pending"; contract tests against a mocked Mac agent only |
| Migrating live user data | Data loss | Import into a new DB file, leave JSON untouched, automatic pre-migration snapshot |
| Uncommitted WIP mixes with V2 changes | Unreviewable diffs | D2 |

---

## Phase 0 — Repository audit ✅

- [x] Inspect repository, packages, routes, MCP tools, skills, runners, persistence, UI (three parallel audits, 2026-11-06)
- [x] Run existing tests: 134 passed / 5 failed / 3 skipped; type checks clean ([gap analysis §1.1](TECHNICAL_GAP_ANALYSIS.md))
- [x] Documents: [ARCHITECTURE_V2](ARCHITECTURE_V2.md), [TECHNICAL_GAP_ANALYSIS](TECHNICAL_GAP_ANALYSIS.md), [DATABASE_DESIGN](DATABASE_DESIGN.md), [AGENT_ARCHITECTURE](AGENT_ARCHITECTURE.md), [SECURITY_ARCHITECTURE](SECURITY_ARCHITECTURE.md), this roadmap
- [ ] Approval of decisions D1–D4

## Phase 1 — Foundation (Critical)

Ordered by dependency. Each increment leaves the app working.

### 1.0 Housekeeping (S) ✅
- [x] Commit current WIP (D2) — commit `a859ad9`
- [x] Fix `mcp-server` `bundle` script quoting so `npm run build` works on Windows — verified: `npm -w @mobpilot/mcp-server run build` succeeds
- [x] Add `tsconfig.json` to appium-runner, doctor, integrations, store, web-runner; root `npm run typecheck` ([scripts/typecheck.mjs](../scripts/typecheck.mjs)) — all 13 workspaces pass
- [x] Fix flaky tests. Root causes found:
  - `server.test.ts`: fixed sleeps, a fake Claude process that dropped buffered replies, and a **product bug**: concurrent JSON writes failed on Windows (`EPERM` on rename, temp-name collisions within one millisecond). Fixed in [json-file.ts](../packages/store/src/json-file.ts) with unique temp names and bounded retry. The old code failed 46/50 overlapping writes; the new code passes ([json-file.test.ts](../packages/store/src/json-file.test.ts))
  - `webhooks/dispatcher.test.ts`: not a sandbox issue; fixed 30–100 ms sleeps were shorter than the first `fetch` on Windows. Now waits for the outcome
  - `doctor.test.ts`: POSIX-only path fixtures; now built with the platform separator
  - Evidence: full suite green 3 runs in a row (143 passed, 3 skipped integration tests)
- [x] Guard `npm run dev` against an inherited `ELECTRON_RUN_AS_NODE` ([apps/desktop/scripts/dev.mjs](../apps/desktop/scripts/dev.mjs)) — verified by launching with the variable set

### 1.1 Security quick wins, no schema change (M) ✅ (one item deferred)
Evidence: full suite 194 passed / 3 skipped, twice in a row; all 13 workspaces type-check; app restarted on the new code and verified (API healthy, 401 without token, daily log written with 7 token values masked and none in clear).
- [x] **adb argument validation** (X1, X14): [core-engine/validate.ts](../packages/core-engine/src/validate.ts) checks serials, package names and AVD names in the adb client and every engine method; mirror route validates the device id. Also found and fixed: `type_text` didn't escape newlines, `?[]{}#!`, so multi-line text could run a second device command; lines are now typed separately with ENTER. Tests: [validate.test.ts](../packages/core-engine/src/validate.test.ts), API 400s in `server.test.ts`
- [x] **Desktop IPC** (X5, X13): [main/policy.ts](../apps/desktop/src/main/policy.ts):
  - `open-path` opens only uploaded document types inside the workspace;
  - `open-trace` opens only `.zip` files in the workspace;
  - `show-item` covers the workspace plus dialog-picked paths;
  - external links: https, or http to the local API only;
  - `will-navigate` guard; permissions denied except clipboard-write and fullscreen.

  *Deviation:* not an id-only IPC API (renderer unchanged). Tests: [policy.test.ts](../apps/desktop/src/main/policy.test.ts)
- [x] **Host paths** (X5): export folder, APK install and APK audit accept only paths inside the workspace or picked in a native dialog this session ([security/host-paths.ts](../packages/http-api/src/security/host-paths.ts)); 403 otherwise
- [x] **`web_goto`** (X11): http(s) only; metadata/link-local always blocked; local/private hosts only when the project itself runs on one ([security/url-policy.ts](../packages/http-api/src/security/url-policy.ts)). *Deviation:* public hosts stay allowed (third-party login/payment flows)
- [x] **Errors and token** (X7, X8): timing-safe token compare; unexpected 500s return a request id instead of the message; 4xx/502/503 messages kept; secrets redacted from messages
- [x] **Logging** (X7): pino JSON to `<userData>/logs/api-YYYY-MM-DD.log`, 14 days kept, URLs with token-like params masked, headers not logged ([logging.ts](../packages/http-api/src/logging.ts)); `redactSecrets` / `redactUrl` in [shared/redact.ts](../packages/shared/src/redact.ts)
- [x] **Uploads** (X10): content must match extension (magic bytes / UTF-8), MIME decided by the server, size checked before base64 decode, DOCX zip-bomb guard + 30 s extraction timeout, downloads with `nosniff`, sandbox CSP, attachment except PDF/images ([security/uploads.ts](../packages/http-api/src/security/uploads.ts))
- [ ] **Deferred:** streamed multipart uploads (needs renderer upload changes; current JSON/base64 path is bounded)
- [x] **Outbound** (X9): Jira, ClickUp and webhooks go through `safeFetch` ([security/outbound.ts](../packages/http-api/src/security/outbound.ts)):
  - https only, or http to loopback;
  - metadata/link-local blocked, checked again after DNS resolution;
  - 15 s timeout; redirects not followed.

  Webhooks get a per-registration HMAC secret (`x-mobpilot-signature`, shown once), a 10 s timeout and host-only logging. The Jira site must be https. *Deviation:* private-network targets stay allowed (on-prem Jira/CI); agent access to these routes is closed in 1.5
- [x] **Secrets** (X8): when OS encryption is unavailable, saving tokens fails with a 503 and a clear message; earlier plain values remain readable
- [x] **Prompt injection** (X2): `UNTRUSTED_RULE` in the system prompt, workspace CLAUDE.md and every skill. MCP tool outputs from app screens, web pages, logs, console and build audits are wrapped in `<untrusted>`, which content can't close
- [x] **Agent file access** (X6): the agent's only extra directory is a per-project `agent-view` of **read-only copies**. Text documents are wrapped; PDFs and images are copied; evidence is not exposed ([services/agent-view.ts](../packages/http-api/src/services/agent-view.ts))

### 1.2 Database foundation (L) — needs D1
- [x] **Spike (2026-11-06):** Electron 44.10.2 ships Node 24.22.2 with SQLite 3.53.4. `node:sqlite` works in the Electron main process **and** in `ELECTRON_RUN_AS_NODE` mode: WAL, enforced foreign keys, transaction rollback, `VACUUM INTO` backup. Electron 33 confirmed: `ERR_UNKNOWN_BUILTIN_MODULE`. No native module needed
- [x] **Electron 33.4.11 → 44.10.2** (pinned exactly in `apps/desktop/package.json` and `electron-builder.yml`). Electron 33 was out of support; 43–45 are the supported lines.
  - Evidence: 13/13 workspaces type-check; full suite 194 passed / 3 skipped; dev app boots, loads the existing project with all requests 200/204; the live Playwright browser works.
  - Script runtime on Node 24 checked: appium 2.19.0, @playwright/test 1.60.0, esbuild and webdriverio load.
  - Note: npm's `allowScripts` blocks Electron's postinstall; run `node node_modules/electron/install.js` after `npm install` on a fresh checkout.
- [ ] Packaged build check (`release:win`, `release:linux`) on Electron 44. **Linux: pending, no Linux machine in this session.** A real device run (Appium) on Node 24 is also still to be verified
- [ ] `Db` interface + adapter, migration runner with checksums, M001 schema ([DATABASE_DESIGN §5](DATABASE_DESIGN.md))
- [ ] Repositories for existing entities + `Store` compatibility façade; all existing http-api tests pass unchanged
- [ ] JSON importer (transactional, idempotent, skips and reports invalid files); tests with fixture workspaces including corrupt files
- [ ] Transactional TC/BUG code allocation (fixes duplicates)
- [ ] Script versions kept (`script_versions`) (D6)
- [ ] Backup (`VACUUM INTO` + zip) and offline restore; pre-migration snapshot
- [ ] Relative document paths

### 1.3 Execution reliability + result integrity (L) — new `@mobpilot/execution`
- [ ] `ResultStatus` (PASS/FAIL/BLOCKED/ERROR/SKIPPED), `FailureClass`, insert-only `test_results`, attempts
- [ ] Deterministic classifier replacing `isEnvironmentError`; table-driven tests from real Playwright/WDIO error samples
- [ ] Test case status derived from latest result; `legacy (unverified)` for imported statuses (R1–R4)
- [ ] `update_test_case` → `record_manual_result` semantics (evidence required, labelled manual) (D4)
- [ ] Map runs to cases via `script_test_cases`, not the title regex (R3)
- [ ] DB-backed queue + `resource_locks` shared by executions, agent sessions and manual input (E1–E3)
- [ ] Streaming per-test results from the WDIO harness and Playwright reporter; partial results kept on cancel/crash (E7)
- [ ] Hard per-test timeout in the harness; process-tree kill on Windows (E5, E6)
- [ ] Retry policy with attempt history; flaky marking from attempts (E8, R7)
- [ ] Startup recovery: `running` → `interrupted`, locks released, SSE streams closed; MCP polling ceiling (E4, E12)
- [ ] Android per-execution logcat capture + crash/ANR watcher + video segments (E9, E10)
- [ ] Work-dir cleanup and artifact deletion with runs (E11)
- [ ] Integration test with a fake adapter covering queue → lock → attempts → retry → cancel → recover

### 1.4 Requirements, traceability, coverage (L) — new `@mobpilot/coverage`
- [ ] Modules, requirements, scenarios, module-category applicability; CRUD routes with Zod
- [ ] Requirement ↔ case, script ↔ case link APIs
- [ ] Coverage engine with the definitions in [ARCHITECTURE_V2 §6](ARCHITECTURE_V2.md); property tests (e.g. coverage never rises without a PASS row)
- [ ] MCP tools: `save_modules`, `save_requirements`, `save_module_categories`, `save_scenarios`, `link_requirements`, `get_coverage`
- [ ] Skills: `requirement-analyst`, `test-planner`; `test-case-writer` updated for links and design status

### 1.5 Approvals, audit, authorization (M)
- [ ] DB-backed question/approval broker (survives restart) (A3, R8)
- [ ] Approval checks for: case approval, Prod runs, audit-finding resolution by the agent (R9)
- [ ] Principals; per-session agent tokens held in memory only, not written to `mcp.json` (X3, X4)
- [ ] `requireProject` on every project route; agent principal restricted to its project; only users answer questions
- [ ] Hash-chained `audit_log` written in the same transaction as each mutation; verify endpoint
- [ ] Signed short-lived URLs replace `?token=`
- [ ] Resume in-flight guard (A2)

### 1.6 Reporting (M) — new `@mobpilot/reporting`
- [x] **Bug report (PDF + HTML), delivered early on request (2026-11-17)**, built from persisted bug and artifact records only ([reports/bug-report.ts](../packages/http-api/src/reports/bug-report.ts)):
  - **Content:** a cover with app/version/devices and totals by severity, category, priority and status; an index; then one page per bug with every field and the highlighted screenshot.
  - **Safety:** passwords, OTPs and keys are redacted in the report copy; text is HTML-escaped; the PDF window renders with JavaScript off.
  - **Output:** screenshots are downscaled to JPEG for a shareable size (21 bugs = 24 pages, 2.2 MB).
  - **Ways to get it:** "Export PDF report" button on Bugs; `GET /projects/:pid/reports/bugs.{pdf,html}`; CLI `MobPilot --export-bug-report=<projectId> --out=<file.pdf>`.
  - **Tests:** `bug-report.test.ts`, `server.test.ts`. Later this moves into `@mobpilot/reporting`.
- [ ] Execution report, Executive summary (HTML + CSV + PDF via the same renderer)
- [ ] Rule-computed recommendation; LLM narrative number-check
- [ ] Evidence bundle export
- [ ] Test: report rows equal DB rows for seeded fixtures (acceptance 16)

### 1.7 UI for Phase 1 (L)
- [ ] Requirements + RTM screen
- [ ] Coverage dashboard (requirement, execution, category gaps)
- [ ] Executions screen (queue, live progress, attempts, interrupted state)
- [ ] Reports screen
- [ ] Approvals inbox in Studio; "legacy (unverified)" and "manual" badges on cases

## Phase 2 — Platform expansion

- [ ] 2.1 `@mobpilot/api-runner` (L): spec format, environments, auth, assertions, JSON Schema, chaining, data-driven, Prod method guard, HAR evidence, adapter, MCP `api_send`, `api-test-author` skill
- [ ] 2.2 Web (M): Firefox/WebKit projects, viewport profiles, console/network failure capture, axe scans, trace retain-on-failure
- [ ] 2.3 `@mobpilot/visual` (L): baselines + approval, masks, pixel diff, structural layout checks, color ΔE, review UI; OCR optional
- [ ] 2.4 iOS (L): `apps/mac-agent`, `@mobpilot/ios-bridge`, pairing + signed transport, `IosExecutionAdapter`, `ios-script-author` skill, Studio support. **Validation on real Mac hardware: pending infrastructure (D3)**
- [~] 2.5 Android capabilities (M):
  - [x] **Permissions** (2026-11-18): `list_permissions` / `set_permission` tools (pm grant/revoke, name-validated); agent checklist for allowed / denied / first-time prompt / revoked-while-in-use. Tests: `parse/permissions.test.ts`, `validate.test.ts`, `server.test.ts`, `tools.test.ts`
  - [x] **Interaction states**: `long_press` tool captures the screen while held (pressed-state bugs such as stray shadows); agent checklist for long press, double/rapid tap, pressed/disabled/focused looks
  - [ ] Network toggles (where supported), device matrix metadata
- [x] **Bug quality** (2026-11-18): titles "Module – Mobile|Web – Dev|UAT|Prod – summary"; plain-language description/steps/actual/expected + optional Note; 1–5 labelled red boxes drawn by the desktop (Chromium) annotator, plain boxes as fallback; Description/Note rows in the PDF

## Phase 3 — AI improvements

- [ ] 3.1 TaskOrchestrator: task DAG, role tokens, specialist spawning, output schemas, concurrency limits ([AGENT_ARCHITECTURE §3](AGENT_ARCHITECTURE.md))
- [ ] 3.2 Policy engine (role × action) enforced on every MCP-facing route
- [ ] 3.3 Mode → task templates for the 5 modes; V1 single-agent fallback setting
- [ ] 3.4 Validation agent + `validation` rows; "PASS (disputed)" in reports; sign-off block
- [ ] 3.5 Exploration map (nodes/edges), loop guard, budgets, `app-explorer` skill
- [ ] 3.6 Healing engine: AST diff classifier, approval gating per change type, `healing_records`, attempt limit server-side
- [ ] 3.7 Studio: per-role task view

## Phase 4 — Advanced QA

- [ ] 4.1 Environments UI + Prod-safe suites; test data manager with leases, generators, secret references, cleanup
- [ ] 4.2 Suites + regression selection. Partly done (2026-12-07): the agent-driven regression pass (scope by module and priority; bugs, then scripts, then cases, Critical first; a report per pass) and bug retest exist. Saved suites and build-to-build comparison are still open.
- [ ] 4.3 Device/browser matrix + compatibility report
- [ ] 4.4 Accessibility for Android/iOS (structured checks) + a11y report section
- [ ] 4.5 Performance capture per execution + thresholds
- [ ] 4.6 Network simulation (web offline/throttle, Android toggles, API fault cases)
- [ ] 4.7 Schedules (runs while the app is open; documented)
- [ ] 4.8 Notification center
- [ ] 4.9 Analytics dashboard

## Ongoing hardening (pick up alongside phases)

- [ ] Reproducible runtime install (lockfile, exact versions); fix missing `prune` script (E16)
- [ ] Appium: don't adopt unknown servers; collision-free `systemPort` allocation (E14)
- [ ] Validate device id before run (E15)
- [ ] Align WDIO harness semantics with exported projects (E13)
- [ ] `/events` SSE per-project filtering (X12)
- [ ] Update the stale docs-site architecture page

---

## Acceptance criteria tracker

Status values: not started · in progress · **passed (evidence: …)** · failed · **infrastructure validation pending**.

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 1 | Existing project creation still works | baseline passing (V1) | `server.test.ts` |
| 2 | SOW uploads still work | baseline passing (V1) | `server.test.ts` |
| 3 | Existing agent sessions still work | baseline passing (V1, fake runner) | `server.test.ts` |
| 4 | Existing MCP tools still work | baseline passing (V1) | `mcp-server/tools.test.ts` |
| 5 | Android device discovery works | baseline unit tests only; real device not verified | `core-engine/*.test.ts` |
| 6 | Android Appium execution works | integration test skipped (needs device) | `appium-runner/run.int.test.ts` |
| 7 | Playwright execution works | integration test skipped (needs runtime) | `web-runner/playwright-test.int.test.ts` |
| 8 | Test case generation works | not started (V2) | — |
| 9 | Bug reporting works | baseline passing (V1) | `server.test.ts` |
| 10 | Screenshot and video evidence work | not started (V2) | — |
| 11 | Existing integrations continue to work | baseline passing (V1) | `integrations.test.ts`, `dispatcher.test.ts` |
| 12 | SQLite persistence and migrations work | not started | — |
| 13 | API execution works | not started | — |
| 14 | Execution recovery works | not started | — |
| 15 | Coverage calculations are accurate | not started | — |
| 16 | Reports match persisted execution results | not started | — |
| 17 | Security and permission checks work | in progress: 1.1 checks passed (evidence: `validate.test.ts`, `policy.test.ts`, `security/*.test.ts`, `logging.test.ts`, `server.test.ts`); authorization (1.5) not started | — |
| iOS | iOS execution | **infrastructure validation pending** (no Mac available to this session) | — |

"Baseline" rows describe V1 behaviour today. They must be re-verified after each phase; they do not count as V2 acceptance.
