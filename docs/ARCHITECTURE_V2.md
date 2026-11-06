# MobPilot V2 — Architecture

Status: **proposed, awaiting approval** · Baseline: [ARCHITECTURE.md](ARCHITECTURE.md) (V1) · Gaps: [TECHNICAL_GAP_ANALYSIS.md](TECHNICAL_GAP_ANALYSIS.md)
Companion documents: [DATABASE_DESIGN.md](DATABASE_DESIGN.md) · [AGENT_ARCHITECTURE.md](AGENT_ARCHITECTURE.md) · [SECURITY_ARCHITECTURE.md](SECURITY_ARCHITECTURE.md) · [IMPLEMENTATION_ROADMAP.md](IMPLEMENTATION_ROADMAP.md)

## 1. Goal

A QA engineer uploads an SOW/PRD, connects an Android or iOS device, a website or an API, and MobPilot:

1. extracts requirements;
2. plans module-wise test cases across the relevant testing categories;
3. explores the app;
4. automates and executes the tests;
5. validates the outcomes independently;
6. files evidence-backed defects;
7. produces a traceable QA report and sign-off recommendation.

Every number in that report comes from persisted execution records.

## 2. Architectural decisions

| # | Decision | Rationale |
|---|---|---|
| AD1 | **Evolve, don't rewrite.** Keep the Electron + React + Fastify + MCP + Claude Code CLI stack, the HTTP-API-first design (UI and agents share one API), and all `/api/v1` routes | It works; the gaps are in data model, enforcement and execution, not in the stack |
| AD2 | **SQLite for structured data, NDJSON for agent events, files for evidence** behind the existing `Store` façade | Relations, transactions and indexes are prerequisites for traceability and coverage ([DATABASE_DESIGN](DATABASE_DESIGN.md)) |
| AD3 | **Results are produced by runners, never by the LLM.** Test case status is derived from insert-only result rows | Fixes the core integrity gaps R1–R7 |
| AD4 | **One unified test model** (requirement → module → scenario → case → script → execution → attempt → result → defect) for all four platforms, with a platform-specific **ExecutionAdapter** per runner | Unified reporting and coverage, specialised execution |
| AD5 | **Master orchestrator + server-spawned specialist tasks** with role-scoped tokens; deterministic services for queueing, coverage and reporting | Enforceable permissions and true validator independence without nine always-on processes ([AGENT_ARCHITECTURE](AGENT_ARCHITECTURE.md)) |
| AD6 | **iOS runs on a Mac.** A separate `mac-agent` service runs on macOS with Xcode; the desktop app talks to it over an authenticated channel. When MobPilot itself runs on a Mac, the same agent runs locally | XCUITest/WebDriverAgent can't run on Windows or Linux |
| AD7 | **No new native modules.** Prefer built-in Node APIs and pure-JS/WASM libraries | Keeps packaging simple (existing deliberate rule). The SQLite driver choice is the one open decision ([DATABASE_DESIGN §3](DATABASE_DESIGN.md)) |
| AD8 | **Server-enforced policy** for approvals, locks, result provenance and destructive actions; prompts explain the rules but don't enforce them | Prompt-only rules are bypassable by mistakes or injection |
| AD9 | **PDF via Electron `printToPDF`** of the same HTML used for HTML exports | One template, no new dependency |

## 3. Layered view

```
┌──────────────────────────── Layer 1 · Desktop app (Electron + React) ────────────────────────────┐
│ Projects & docs · Requirements/RTM · Test plan & cases · Studio (mirror + agent team) · Explore map│
│ Executions & queue · Results/validation · Bugs · Visual review · Coverage · Reports · Analytics   │
│ Devices/matrix · Environments & test data · Schedules · Notifications · Settings & integrations  │
└───────────────────────────────▲──────────────────────────────────────────────▲──────────────────┘
                     fetch / SSE (signed URLs)                       IPC (dialogs, printToPDF, open)
┌───────────────────────────────┴── Layer 2 · API gateway + services (Fastify) ─┴──────────────────┐
│ auth (principals) · project authz · Zod validation · error handler · pino logs + redaction        │
│ audit log · SSE hub · uploads · policy engine (role × action → allow/approve/deny)                │
│ services: Projects · Requirements · TestDesign · Coverage · Execution · Healing · Bugs · Visual   │
│           TestData · Environments · Devices · Approvals · Reports · Schedules · Notifications     │
└───────┬───────────────────────┬─────────────────────────┬─────────────────────────┬──────────────┘
        │                       │                         │                         │
┌───────▼─────── Layer 3 · Orchestration ─┐   ┌───────────▼── Layer 4 · Execution engine ─────────────┐
│ AgentManager (sessions, 5 modes)        │   │ ExecutionService: queue · locks · timeouts · retries  │
│ TaskOrchestrator (task DAG, locks,      │   │ attempts · crash detection · evidence · recovery      │
│   role tokens, approval gates)          │   │ adapters: Android (appium-runner) · iOS (mac-agent)   │
│ Claude processes: orchestrator +        │   │           Web (web-runner) · API (api-runner)         │
│   specialists ── MCP server (bundle)    │   │ Visual engine · A11y · Perf/Network probes            │
└─────────────────────────────────────────┘   └───────────────────────────────────────────────────────┘
        │                                                           │
┌───────▼──────────── Layer 5 · Persistence ────────────────────────▼──────────────────────────────┐
│ SQLite (mobpilot.db): structured data + audit log │ NDJSON: agent events │ files: evidence, docs  │
└──────────────────────────────────────────────────────────────────────────────────────────────────┘
        Devices: Android (adb, local) · iOS (remote/local Mac agent) · Browsers (Chromium/Firefox/WebKit) · APIs
```

## 4. Package plan

Existing packages are extended. New packages are added only where a component has its own dependencies or must be
tested in isolation.

| Package | Change | Content |
|---|---|---|
| `@mobpilot/shared` | extend | V2 types and Zod schemas (Requirement, Module, Scenario, Execution, Attempt, TestResult, Approval, …), `ResultStatus`, `FailureClass`, `redact()`; V1 types kept |
| `@mobpilot/store` | extend | `Db` interface + SQLite adapter, migrations, repositories, JSON importer, `Store` compatibility façade |
| `@mobpilot/http-api` | extend | principals/authz, policy engine, audit, pino, new routes and services listed in §3 |
| `@mobpilot/ai-orchestrator` | extend | role prompts, per-role workspaces and skills, `TaskOrchestrator` support (spawn specialist, output schemas) |
| `@mobpilot/mcp-server` | extend | role-gated tool registry; new tools ([AGENT_ARCHITECTURE §8](AGENT_ARCHITECTURE.md)) |
| `@mobpilot/core-engine` | extend | arg validation (X1), permissions grant/revoke, network toggles, crash/ANR watcher, logcat capture per execution |
| `@mobpilot/appium-runner` | extend | `ExecutionAdapter` for Android; streaming partial results; per-test hard timeout; video; iOS caps builder (shared with mac-agent) |
| `@mobpilot/web-runner` | extend | `ExecutionAdapter` for web; Firefox/WebKit projects; viewports; attempt-level results; console/network failure capture; axe hook |
| **`@mobpilot/execution`** | **new** | ExecutionService: queue, lock manager, retry policy, attempt recorder, status classifier, crash recovery, adapter interface |
| **`@mobpilot/coverage`** | **new** | pure functions + SQL for coverage and RTM (§6); no I/O beyond the `Db` interface |
| **`@mobpilot/api-runner`** | **new** | API test engine (§9) |
| **`@mobpilot/visual`** | **new** | baselines, pixel diff with masks, layout heuristics, optional OCR (§10); reuses the pure-JS PNG codec from `http-api/annotate.ts` (moved here) |
| **`@mobpilot/reporting`** | **new** | report data builders + HTML/CSV renderers; PDF via an injected `printToPdf` (Electron main) |
| **`@mobpilot/ios-bridge`** | **new** | client for the Mac agent: device list, inspect, input, screenshot, logs, run |
| **`apps/mac-agent`** | **new app** | macOS service: Appium + XCUITest driver, `xcrun simctl`/`devicectl`, logs, recordings, job runner |
| `@mobpilot/integrations`, `webhooks`, `doctor`, `build-audit` | extend | SSRF guards and HMAC (webhooks); new doctor checks (Firefox/WebKit, Mac agent reachability); build audit unchanged |

Test data, environments, schedules and notifications are **services inside `http-api`** backed by `store`
repositories, not separate packages.

## 5. Multi-platform execution

All adapters implement:

```ts
interface ExecutionAdapter {
  platform: 'android' | 'ios' | 'web' | 'api';
  prepare(ctx: ExecContext): Promise<void>;             // materialize files, resolve secrets, start servers
  run(ctx: ExecContext, sink: ResultSink): Promise<RunOutcome>;  // streams per-test results as they finish
  cancel(ctx: ExecContext): Promise<void>;              // kills the process tree, flushes partial results
  collectEvidence(ctx: ExecContext): Promise<EvidenceRef[]>;
}
```

`ResultSink.testFinished()` writes a `test_results` row immediately, so cancel and crash keep partial results (E7).

### 5.1 Android (extend existing)

| Capability | Implementation |
|---|---|
| Physical device / emulator | existing `DeviceEngine`, `avd.ts`; device matrix metadata stored in `devices` |
| Install / launch | existing; `install` restricted to uploaded builds |
| UI hierarchy, screenshot | existing |
| Screen recording per execution | `screenrecord` segments (180 s device limit) chained per execution; stopped device-side on cancel (E10) |
| Device logs per execution | `logcat -c` at start, streamed to `evidence/<exec>/logcat.txt` through the redactor |
| Crash/ANR detection | logcat watcher for `FATAL EXCEPTION` / `ANR in <pkg>` / process death of the app package; marks the running test FAIL with `failure_class = product_defect` (crash) and attaches the trace |
| Permissions | `pm grant/revoke`, `appops set`; exposed as test steps and MCP tools; `autoGrantPermissions` becomes a per-suite setting so permission tests are possible |
| Network interruption | `svc wifi/data enable/disable`, `cmd connectivity airplane-mode` (emulator: also `adb emu network speed/delay`). Marked "where supported"; unsupported devices return `BLOCKED: capability unavailable` |
| Device info | existing `getprop`; extended to manufacturer, model, OS, resolution, density for the matrix |

### 5.2 iOS (new, requires macOS)

```
MobPilot desktop (Windows/Linux/macOS)                       Mac (macOS + Xcode)
┌──────────────────────────────┐   HTTPS, pinned cert,     ┌───────────────────────────────────────┐
│ @mobpilot/ios-bridge          │   HMAC-signed requests   │ apps/mac-agent (Node service)          │
│  IosDeviceEngine (same shape  │ ───────────────────────► │  devices: xcrun devicectl / simctl list │
│  as Android DeviceEngine)     │                          │  simulators: simctl boot/shutdown       │
│  IosExecutionAdapter          │ ◄─────────────────────── │  install/launch: simctl / devicectl     │
│                               │   results + evidence     │  UI tree, input: Appium XCUITest + WDA  │
└──────────────────────────────┘   (sha256 verified)       │  screenshot/video: simctl io / Appium   │
                                                           │  logs: log stream / devicectl           │
                                                           │  runs: WDIO specs with XCUITest caps    │
                                                           └───────────────────────────────────────┘
```

- Pairing, transport and scope rules: [SECURITY_ARCHITECTURE §3.12](SECURITY_ARCHITECTURE.md).
- On a Mac the agent runs on `127.0.0.1` with the same protocol (one code path).
- The script framework is `appium-xcuitest`, the same WDIO harness with XCUITest capabilities.
  `ios-script-author` covers iOS locator strategies (accessibility id, `-ios predicate string`, `-ios class chain`).
- **External dependencies (cannot be satisfied from this Windows workstation):**
  - a Mac with Xcode;
  - for real devices: an Apple Developer team, WebDriverAgent signing and provisioning, and the device in
    Developer Mode.

  Until validated on that hardware, iOS acceptance is reported as **"infrastructure validation pending"**.

### 5.3 Web (extend existing)

| Capability | Implementation |
|---|---|
| Browsers | Playwright projects for `chromium`, `firefox`, `webkit`, chosen per execution (matrix). Doctor installs the selected browsers |
| Responsive | named viewport profiles (mobile/tablet/desktop + custom) as additional projects |
| Console errors / failed requests | per-test listeners record `console.error`, `pageerror`, `requestfailed` and HTTP ≥ 400 responses into evidence; configurable to fail the test |
| Trace | `trace: 'retain-on-failure'` by default (all traces keep disk use high), with `on` as an option |
| Screenshot comparison | visual engine (§10) |
| Accessibility | `@axe-core/playwright` scan step (WCAG 2.1 AA ruleset default) → findings stored, linked to results |

### 5.4 API (new) — see §9

## 6. QA Coverage Engine

**Chain:** Requirement → Module → Scenario → Test case → Script → Execution/Attempt → Result → Defect, all as
foreign keys ([DATABASE_DESIGN §5.2–5.5](DATABASE_DESIGN.md)).

**Testing categories (17):** functional, positive, negative, validation, boundary, edge, ui_ux, visual,
compatibility, accessibility, security, performance, network, permission, content, stability, regression.
Each module has an applicability row per category. `not applicable` requires a reason, which is shown in the
report.

**Metrics** (per project, module, requirement, category; for a chosen scope = a suite, cycle or date range):

| Metric | Definition |
|---|---|
| Requirements total | requirements with status ≠ `out_of_scope` |
| Requirements designed | ≥ 1 linked test case with `design_status = approved` |
| Requirements verified | **every** linked approved case has latest result PASS in scope, and none is disputed by validation |
| Requirements failing | any linked case has latest FAIL |
| Requirements unverified | total − verified (split into: no cases / not executed / blocked or error) |
| Cases generated | all non-deprecated cases |
| Cases approved | `design_status = approved` |
| Cases executed | approved cases with a result in scope |
| PASS / FAIL / BLOCKED / ERROR / SKIPPED | count of latest results by status |
| NOT EXECUTED | approved − executed (derived, never stored) |
| **Requirement coverage %** | verified ÷ total |
| Design coverage % | designed ÷ total (labelled as such, never presented as coverage) |
| Execution coverage % | executed ÷ approved |
| Pass rate % | PASS ÷ executed |
| Category gap | applicable category with 0 approved cases for the module |

Rule: generated cases alone never count toward coverage.

## 7. Execution reliability

**Statuses (per test result):**

| Status | Meaning | Typical sources |
|---|---|---|
| PASS | all required assertions passed | runner |
| FAIL | product did not meet expected result | assertion failure; app crash/ANR |
| BLOCKED | prerequisite unavailable | before-hook/precondition failure, missing test data, device capability unavailable, dependent case failed |
| ERROR | automation/infra error prevented validation | locator not found, timeout, session/driver error, runner crash |
| SKIPPED | intentionally excluded **with reason** | `test.skip(reason)`, suite filter |
| NOT EXECUTED | no result | derived |

**Execution states:** `queued → running → completed | cancelled | interrupted | error`.

**Classifier** (`@mobpilot/execution/classify.ts`): deterministic first pass from runner error types and messages
(e.g. Playwright `expect` failure → FAIL/assertion; `TimeoutError` waiting for a locator → ERROR/timing; WDIO
`no such element` → ERROR/locator; session creation failure → ERROR/environment). It replaces the broad
`isEnvironmentError` regex. The Bug Analyst may **add** a reclassification row with a reason; the original stays.

**Mechanics:**

| Feature | Design |
|---|---|
| Queue | DB-backed `executions` in `queued` state; a scheduler loop starts work when the target's lock is free; FIFO per target, priority for `heal`/reproduce |
| Device locking | `resource_locks` shared with agent sessions and manual input (E2, E3); acquired atomically in a transaction |
| Timeouts | per test (hard: the harness kills the test's driver session on timeout, fixing E6) and per execution (kills the process tree; Windows: `taskkill /T /F`) |
| Retries | policy per suite: retry ERROR up to N (default 1); FAIL not retried by default (optional "confirm failure" re-run measures reproducibility). Each retry = a new attempt; earlier results are kept; final view marks `flaky` if attempts disagree |
| Crash detection | Android logcat watcher; iOS crash logs from the Mac agent; web `pageerror`/crash events |
| Evidence | screenshot on failure (and on pass, configurable), video per execution (Android/iOS) or retain-on-failure (web), logs, trace, HAR (API) |
| Cancellation | flushes streamed results, marks the remaining tests NOT EXECUTED (no row), kills the tree, releases locks |
| Recovery | on startup: `running` executions → `interrupted`; locks released; streams closed with a final event; MCP `run_script` polling has a ceiling and treats `interrupted` as terminal (E4) |
| Test data cleanup | per-suite cleanup hooks + test-data leases released at the end; failures logged as warnings on the execution |
| Work dir cleanup | `work/<execution>` deleted after evidence import; retention setting for debugging (E11) |
| History | executions, attempts and results are never updated after completion |

## 8. Self-healing engine

Builds on `locator-healer` and adds server enforcement.

- **Failure classes:** locator, timing, flow_change, assertion, environment, device, product_defect, framework.
- **Healing permissions:**
  - **locator and wait** changes are proposed automatically, shown to the user, and applied without approval
    (setting: "require approval for all healing", default off);
  - **flow** changes need approval;
  - **assertion** changes need explicit approval, and the diff highlights changed `expect`/expected strings;
  - **product_defect** goes to the bug flow and is never healed;
  - **environment/device/framework** failures are reported as ERROR/BLOCKED and not healed.
- The server classifies the diff itself (AST-level for TS specs: changed selector literals → locator; added
  `waitFor*` → wait; changed `expect` calls → assertion; other statement changes → flow). The agent's claimed
  classification is checked against this.
- **Records:** `healing_records` holds the original version, the new version, the diff, the failure reason, the
  explanation, the approval, and the before and after results.
- **Limit:** 3 attempts per test per execution, configurable and enforced by the server.

## 9. API testing engine (`@mobpilot/api-runner`)

| Component | Design |
|---|---|
| Spec format | `api` framework scripts: JSON/YAML collections of requests, each with `method`, `url` (with `{{vars}}`), headers, body, `auth`, `extract`, `assert`. TypeScript specs also allowed for complex flows (run with the same harness approach) |
| Request builder | URL/template resolution, query, JSON/form/multipart bodies |
| Environment manager | uses the `environments` table; variable precedence: execution override → environment → collection defaults |
| Auth handler | none, basic, bearer, API key (header/query), OAuth2 client credentials (token cached per execution); credentials are secret references |
| Test data manager | data-driven rows from `test_data_sets`; generators for unique values; boundary/negative variants from field rules (min/max length, numeric limits, required, type) |
| Assertion engine | status, headers, JSONPath (`equals`, `contains`, `matches`, `exists`, `type`), JSON Schema (Ajv, draft 2020-12), `responseTimeMs <`, body size |
| Chaining | `extract` → variables available to later requests; dependency failure marks dependents BLOCKED |
| Runner | Node `fetch` (undici) with per-request timeout, redirects off by default, TLS verification on; Prod safety: methods other than GET/HEAD/OPTIONS require allow-listing and approval |
| Evidence | redacted request/response pairs (HAR-like JSON) per test |
| Report | results flow into `test_results` like every other platform |

## 10. Visual validation engine (`@mobpilot/visual`)

| Capability | Approach |
|---|---|
| Screenshot comparison | pixelmatch-style diff (pure JS) with anti-aliasing tolerance; threshold per baseline |
| Baselines | keyed by screen key + device/viewport profile; `candidate → approved` via an approval record; history kept |
| Masks / dynamic regions | rectangles or selectors (resolved to bounds at capture) excluded from the diff |
| Text overflow, clipping | from structure, not pixels: web DOM (`scrollWidth > clientWidth`, `text-overflow`), Android/iOS node bounds outside parent, ellipsized text |
| Overlap, alignment, spacing | bounding-box analysis of sibling elements (overlap area, edge-alignment deviation, spacing variance) |
| Color comparison | per-region mean ΔE (CIEDE2000) against baseline or design tokens |
| Image cropping | rendered vs natural aspect ratio (web); image view bounds vs drawable (Android, where exposed) |
| Responsive layout | the same checks across viewport profiles |
| OCR | optional `tesseract.js` (WASM) when structural text is unavailable (canvas, images); off by default because of model size |

Findings are stored as `visual_comparisons` with a triage state (`new/accepted/bug/ignored`). **Nothing becomes a
bug automatically.** A human, or the Bug Analyst with human review, promotes a finding.

## 11. Reporting engine (`@mobpilot/reporting`)

Three primary reports, each with HTML, CSV and PDF output plus an evidence bundle (zip with relative links):

1. **Test Execution Report.** Columns: Test Case ID, Requirement ID(s), Module, Submodule, Scenario, Steps, Test
   Data (redacted), Expected, Actual, Status, Comments (required, explaining the status), Execution Date, Platform,
   Device/Browser, Evidence reference. Validation state is shown next to each PASS.
2. **Bug Report.** Bug ID, Title, Module, Description, Steps, Expected, Actual, Severity, Priority, Environment,
   Device/OS, Screenshot, Video, Logs, Reproducibility, Status, external link. Root cause is shown only as
   "Hypothesis".
3. **Executive QA Summary.** Project, app version (from the build audit or the user), platform(s), scope, modules
   tested, requirement and case totals, the status counts above, requirement and execution coverage,
   defects by severity, outstanding issues, UI/UX, security and compatibility findings, and the
   **rule-computed recommendation** with an LLM-written explanation that is checked against the data.

Every report records `generated_at`, scope and filters, and a hash of the source rows. Reports show "unverified"
and "legacy" labels where applicable. They are built only from DB rows; the LLM never supplies a status or a count.

## 12. Test data, environments, devices

- **Environments:** Dev / QA / UAT / Staging / Prod per project, with base URLs, non-secret variables,
  `is_production` and `allow_destructive`. Prod runs need approval and only suites tagged `prod-safe`.
- **Test data manager:** typed data sets (valid, invalid, boundary, account, generated) with secret references,
  generators (unique email/phone/ids with a run-scoped suffix), exclusive **leases** to stop tests interfering, and
  cleanup steps. Data-to-case dependency links feed the RTM.
- **Device & browser matrix:** a `devices` table enriched from adb/Mac agent; saved matrices (e.g. "Android 12–15
  phones + Chromium/WebKit") used by executions and schedules; the compatibility report is a pivot of results by
  target.

## 13. Additional QA features → where they live

| Feature | Implementation (no new package unless noted) |
|---|---|
| Requirement Traceability Matrix | `@mobpilot/coverage` + Requirements screen + RTM export in reporting |
| Regression Test Manager | `suites` (smoke/regression/custom) + "changed since last build" selection (cases linked to modules touched by failing/healed scripts) |
| Test Data Manager | http-api service + `test_data_sets` |
| Device Compatibility Matrix | `devices` + saved matrices + pivot report |
| Accessibility Checker | axe for web (web-runner), structured Android/iOS checks extending `core-engine/locators.ts` a11y heuristics |
| Performance Monitor | existing metrics sampler recorded per execution (Android CPU/PSS/battery, web Navigation/Resource Timing, API response times) with thresholds |
| Network Testing | Android network toggles, Playwright `context.setOffline` / route throttling, API timeouts and retries |
| Notification Center | `notifications` table + UI inbox; sources: approvals waiting, execution finished, schedule failures; webhooks unchanged |
| Scheduled Execution | `schedules` + scheduler loop in http-api (runs while the desktop app is open; documented limitation) |
| QA Analytics Dashboard | queries over results: pass-rate trend, flaky tests, defect density by module, mean time to heal |

## 14. Desktop UI changes

New project navigation (existing views stay):
Requirements (RTM) · Test design (modules × categories, scenarios, cases) · Executions (queue, live progress,
attempts) · Visual review · Coverage · Reports · Analytics.
Global additions: Device matrix, Environments & test data, Schedules, Notification bell.
The Studio agent panel shows tasks per role (collapsible) and an approvals inbox.
All new screens reuse `ui/index.tsx` components, `lib/data.ts` query hooks and SSE invalidation.

## 15. Compatibility

- `/api/v1` routes keep their request and response shapes. New data is additive (e.g. `TestCase.status` is still
  returned, now computed from results, plus `statusSource`).
- Existing JSON data is imported once and kept as a read-only backup.
- Legacy test-case statuses without execution provenance are shown as **"legacy (unverified)"** and never counted
  as executed.
- V1 single-agent mode stays available as a project setting during rollout.
- The existing 30 MCP tools keep their names. Two change behaviour (`update_test_case`, `resolve_audit_finding`);
  this is documented in the release notes.
