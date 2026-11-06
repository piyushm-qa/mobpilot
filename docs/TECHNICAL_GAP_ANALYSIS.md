# MobPilot — Technical Gap Analysis (V1 → V2)

Status: **Phase 0 audit, complete** · Audited: branch `tushar` at `84d8808` plus uncommitted work (25 files, +294/−114) ·
Date: 2026-11-06

This document records what the code does today, measured against the V2 goals. Every finding cites the code. Severity:
**S1** = produces wrong QA results or a security exposure · **S2** = blocks a V2 capability · **S3** = quality or tech debt.

---

## 1. Baseline

### 1.1 Test suite and type checks (run 2026-11-06, Windows, Node 24.19)

| Check | Result |
|---|---|
| `vitest run` (full) | **134 passed, 5 failed, 3 skipped** (142 tests, 29 files) |
| `server.test.ts` in isolation | 14/14 passed. The 3 full-suite failures are timing flakes under load (S3) |
| `webhooks/dispatcher.test.ts` | 2 failures, reproducible. Root cause (found in 1.0): fixed sleeps shorter than the first `fetch` on Windows; the server closed before delivery, hence `ECONNREFUSED`. Test defect, fixed |
| Hidden product bug (found in 1.0) | Concurrent JSON writes to one file fail on Windows (`EPERM` on rename; temp names collide within a millisecond). This made session status updates fail silently. Fixed in 1.0 |
| Skipped | `appium-runner/run.int.test.ts`, `web-runner/playwright-test.int.test.ts` (need a device or browser runtime) |
| `tsc --noEmit` | Clean for ai-orchestrator, build-audit, core-engine, http-api, mcp-server, shared, webhooks, desktop. **No tsconfig** in appium-runner, doctor, integrations, store, web-runner, so these are type-checked only indirectly through importers (S3) |
| Build | `npm run build` fails on Windows: the mcp-server `bundle` script uses single quotes that `cmd.exe` passes literally (`'--external:node:*'`) (S3) |
| Dev run | `npm run dev` crashes if `ELECTRON_RUN_AS_NODE=1` is inherited from the shell (`electron.app` undefined). Environment issue, but worth a guard in `scripts` (S3) |

### 1.2 Runtime facts that constrain the design

- Electron **33.4.11** → embedded Node **20.18.3**. `node:sqlite` is **not available** (verified).
- No native modules ship today. This is a deliberate rule ([docs-site architecture](../docs-site/docs/reference/architecture.md)).
- Script runtime (Electron-as-Node): appium 2.19.0, uiautomator2 driver 4.2.9, webdriverio 9.32.0, @playwright/test 1.60.0.
- Server: fastify 5.8.5, zod 3.25.76, @modelcontextprotocol/sdk 1.29.0, mammoth 1.13.0.

---

## 2. What works and must be preserved

| Capability | Where |
|---|---|
| Electron app with sandboxed renderer (`contextIsolation`, `sandbox`, no `nodeIntegration`) | [main/index.ts:82-87](../apps/desktop/src/main/index.ts) |
| Per-launch API token, required on every route including SSE; loopback-only bind; local-origin CORS | [server.ts:119-126](../packages/http-api/src/server.ts) |
| Zod validation on most request bodies, central error handler | [util.ts:26-75](../packages/http-api/src/util.ts) |
| One Claude Code agent with 5 modes, 6 skills, resume, streaming events to the UI, blocking `ask_user` / `request_approval` | [agents.ts](../packages/http-api/src/services/agents.ts), [skills.ts](../packages/ai-orchestrator/src/skills.ts) |
| 30 MCP tools as thin HTTP clients; Android, web and dual (app + web panel) scopes | [tools.ts](../packages/mcp-server/src/tools.ts) |
| Human-in-the-loop bug review (Save / Not a bug / Save & stop) with annotated screenshots | [bugs.ts](../packages/http-api/src/services/bugs.ts), [annotate.ts](../packages/http-api/src/annotate.ts) |
| Appium/WDIO execution via a bundled runtime and custom harness; Playwright Test execution with trace, screenshot and video-on-failure | [run.ts](../packages/appium-runner/src/run.ts), [playwright-test.ts](../packages/web-runner/src/playwright-test.ts) |
| Static APK build audit (manifest, DEX, ELF, SDKs, permissions, endpoints, secrets) with decisions carried across audits | [build-audit](../packages/build-audit/) |
| Jira and ClickUp filing, outbound webhooks | [integrations](../packages/integrations/), [webhooks](../packages/webhooks/) |
| Doctor/setup wizard for Java, Android SDK, Claude CLI and Playwright | [doctor](../packages/doctor/) |
| Atomic single-file JSON writes, path-safe ids | [json-file.ts](../packages/store/src/json-file.ts), [ids.ts](../packages/store/src/ids.ts) |
| Uncommitted, working: Android app + companion web panel ("dual") support across shared, MCP, API and UI; SSE CORS fix | see §9 |

---

## 3. Result integrity (S1)

These findings mean today's reports can show results that were never produced by an execution.

| # | Finding | Evidence |
|---|---|---|
| R1 | **The agent can mark a test case `passed` without running anything.** `update_test_case` accepts `passed/failed/blocked/pending` from the agent, and the route stores it as-is. "Never claim passed without a run" is a prompt rule only | [tools.ts:147-159](../packages/mcp-server/src/tools.ts), [qa.ts:105-113](../packages/http-api/src/routes/qa.ts), [skills.ts:96](../packages/ai-orchestrator/src/skills.ts) |
| R2 | Test case status is one mutable field written by two writers (agent + run sync). Last writer wins; no history, no provenance (`runId`) | [runs.ts:128-143](../packages/http-api/src/services/runs.ts) |
| R3 | Run results map to test cases by regex on the test title (`TC_[A-Z0-9]+_\d{2,4}`), not by `Script.covers`. Duplicate codes in one script: last one wins | [runs.ts:15,132](../packages/http-api/src/services/runs.ts) |
| R4 | Re-saving a test case with `save_test_cases` resets its status to `pending` (Zod default spread over the record) | [qa.ts:28,85-88](../packages/http-api/src/routes/qa.ts) |
| R5 | No per-test ERROR or BLOCKED status. `RunTestResult.status` is `passed/failed/skipped`. Locator and automation bugs are recorded as product `failed`. Environment detection is a broad regex (`/adb/`, `/appium/i`, `/harness/i`…) that can also misclassify product errors as `blocked` | [shared/index.ts:390,502-520](../packages/shared/src/index.ts) |
| R6 | Runs ending in `error` or `cancelled` never update test cases, so "no session could start" leaves old statuses in place | [runs.ts:116-119](../packages/http-api/src/services/runs.ts) |
| R7 | Retries keep only the last attempt (`t.results.at(-1)`); Playwright's `flaky` outcome is ignored | [playwright-test.ts:71](../packages/web-runner/src/playwright-test.ts) |
| R8 | Approval gating (plan approved before saving cases or running) is enforced only by the prompt; the server never checks it | [skills.ts:56-57](../packages/ai-orchestrator/src/skills.ts) |
| R9 | `resolve_audit_finding` lets the agent record what it describes as "the user's answer" on audit findings, with no user confirmation | [tools.ts:90-103](../packages/mcp-server/src/tools.ts) |
| R10 | The agent writes both the script and the `covers` list, so a trivial always-passing `it('TC_X_001 …')` marks a case passed. Needs independent validation (V2 Validation role) | [tools.ts:223-243](../packages/mcp-server/src/tools.ts) |

## 4. Execution reliability (S1/S2)

| # | Finding | Sev | Evidence |
|---|---|---|---|
| E1 | **No queue.** A busy lane returns HTTP 409. `RunStatus 'queued'` is never assigned | S2 | [runs.ts:41-44](../packages/http-api/src/services/runs.ts) |
| E2 | Lane lock is check → `await put` → set, so two concurrent starts can both run on one device | S1 | [runs.ts:41-51](../packages/http-api/src/services/runs.ts) |
| E3 | **No device lock for agent sessions or manual input.** Two sessions, or a session + a run + the user's mirror, can drive one device at once. Web projects share one Playwright page | S1 | [agents.ts:34](../packages/http-api/src/services/agents.ts), [devices.ts:63-176](../packages/http-api/src/routes/devices.ts), [live.ts:203-209](../packages/web-runner/src/live.ts) |
| E4 | **No crash recovery.** Runs left `running` after a restart are never reconciled; cancel returns `false`, the SSE stream never ends, the UI polls forever and MCP `run_script` loops forever (errors swallowed) | S1 | [runs.ts:20-22](../packages/http-api/src/services/runs.ts), [tools.ts:266-270](../packages/mcp-server/src/tools.ts) |
| E5 | Server shutdown does not cancel runs or kill harness/Playwright children. On Windows `child.kill` doesn't kill the process tree (not verified) | S2 | [server.ts:170-177](../packages/http-api/src/server.ts) |
| E6 | WDIO per-test timeout only races the promise; the timed-out body keeps sending driver commands while the next test starts | S1 | [wdio-run.mjs:119-125](../apps/desktop/runtime/harness/wdio-run.mjs) |
| E7 | Cancel loses partial results (results written only at the end; Playwright cancel returns `tests: []`); `execute()` catch drops output | S2 | [runs.ts:110-111](../packages/http-api/src/services/runs.ts) |
| E8 | No retries in-app (Playwright `retries: 0`; harness `retries()` is a no-op) | S2 | [playwright-test.ts:35-42](../packages/web-runner/src/playwright-test.ts) |
| E9 | No crash/ANR detection; no per-run logcat or Appium log; `ArtifactKind 'log'` never produced although the Run type and Runs UI promise logs | S2 | [shared/index.ts:410](../packages/shared/src/index.ts), [RunsView.tsx:31](../apps/desktop/src/renderer/features/runs/RunsView.tsx) |
| E10 | No video for Android runs; recording is manual only and not tied to runs. `stopAll` leaves device-side `screenrecord` running up to 180 s | S2 | [recorder.ts:10-68](../packages/core-engine/src/recorder.ts) |
| E11 | `work/<runId>` is never cleaned, and deleting a run leaves its artifacts: unbounded disk growth | S3 | [qa.ts:220-223](../packages/http-api/src/routes/qa.ts) |
| E12 | Run SSE stream reads then subscribes, so a run finishing in between leaves the stream hanging | S2 | [qa.ts:227-237](../packages/http-api/src/routes/qa.ts) |
| E13 | WDIO harness differs from the exported wdio/mocha project (`.only` ignored, hooks without `this`, `done` callbacks hang) | S3 | [wdio-run.mjs](../apps/desktop/runtime/harness/wdio-run.mjs) |
| E14 | Any server already on the Appium port is adopted (bundled driver not guaranteed); `systemPort` from a 100-port hash can collide | S3 | [server.ts:38-41](../packages/appium-runner/src/server.ts), [caps.ts:10-14](../packages/appium-runner/src/caps.ts) |
| E15 | Device id not validated before a run; failure surfaces late as an Appium session error | S3 | [qa.ts:194-198](../packages/http-api/src/routes/qa.ts) |
| E16 | Runtime install uses caret ranges and `--no-package-lock`, so builds aren't reproducible; `prune` script points at a missing file | S3 | [scripts/runtime.mjs:24](../apps/desktop/scripts/runtime.mjs) |

## 5. Platform coverage (S2)

| Area | Today | Gap |
|---|---|---|
| Android | ADB + Appium/UiAutomator2, install, launch, UI tree, input, screenshot, manual recording, logcat on demand, metrics, AVD control | No permission grant/revoke (only `autoGrantPermissions`), no network toggling, no per-run logs/video, no crash detection |
| iOS | **None.** `Device.platform: 'android'`, `ProjectPlatform = 'android' \| 'web'`. iOS appears only as build-audit advisory text | Everything. Requires macOS + Xcode; MobPilot runs on Windows/Linux, so a remote Mac agent is needed |
| Web | Playwright, **Chromium only** (runs, live browser, doctor, exported CI) | Firefox/WebKit, responsive viewports, failed-request detection in runs, accessibility, visual comparison |
| API | **None** | Entire module |
| Visual | **None** (no baselines, no pixel diff) | Entire module |
| Accessibility | Heuristic Android inspector hints only ([locators.ts:192-205](../packages/core-engine/src/locators.ts)) | axe-core for web, structured Android a11y checks |
| Performance | Live CPU/PSS/battery SSE (not recorded per run; `parseCpuTotal` returns 0 on parse failure) | Per-run capture, thresholds |

## 6. QA data model and coverage (S2)

| # | Finding | Evidence |
|---|---|---|
| D1 | No Requirement, Module, Scenario or traceability entities. Module is a free string on TestCase | [shared/index.ts:311-331](../packages/shared/src/index.ts) |
| D2 | No coverage engine. Only aggregates: top-bar counts (`/projects/:id/summary`) and run pass rate | [projects.ts:73-90](../packages/http-api/src/routes/projects.ts) |
| D3 | No test plans, suites, cycles, regression sets or schedules | — |
| D4 | No test data management (`testData` is free text); `credentials` documents are stored as plain files and fed to the agent | [shared/index.ts:173](../packages/shared/src/index.ts) |
| D5 | No environments model beyond `Project.env` (`Dev/UAT/Prod`); nothing stops destructive tests on Prod | [shared/index.ts:141](../packages/shared/src/index.ts) |
| D6 | Script versions overwrite earlier file contents (version number increments only) | [store.ts:274-287](../packages/store/src/store.ts) |
| D7 | Healing changes are not recorded beyond the chat; no before/after link | — |
| D8 | Reporting: only per-run HTML (inline screenshots, no logs/trace/video, renders while running) and test-case CSV. No execution report with the V2 columns, no bug report export, no executive summary, no PDF | [qa.ts:241-269](../packages/http-api/src/routes/qa.ts) |

## 7. Persistence (S2)

See [DATABASE_DESIGN.md §1](DATABASE_DESIGN.md) for detail.

- One JSON file per entity, full-directory scans for every list, no indexes, no paging.
- No transactions, migrations, schema versions, backups or validation on read; a single corrupt file breaks the
  whole collection's list (500).
- In-process `KeyedLock` only; creates are unlocked, so TC code allocation can produce duplicates.
- NDJSON event `seq` assigned outside the lock; two first appends can collide.
- Approvals live only inside session event logs and are deleted with the session.
- Absolute document paths stored.

## 8. Security (S1/S2)

See [SECURITY_ARCHITECTURE.md](SECURITY_ARCHITECTURE.md) for the target design.

| # | Finding | Sev | Evidence |
|---|---|---|---|
| X1 | **Device shell injection:** `:pkg` URL param goes unvalidated into `adb shell monkey -p <pkg>` / `am force-stop`; `adb shell` joins arguments into one device-side command | S1 | [devices.ts:169-176](../packages/http-api/src/routes/devices.ts), [device-engine.ts:153-161](../packages/core-engine/src/device-engine.ts) |
| X2 | **No prompt-injection defence.** Documents, web snapshots, UI trees, logcat and `agentInstructions` reach the agent verbatim; no instruction says to treat them as data | S1 | [config.ts:25-31](../packages/ai-orchestrator/src/config.ts), [prompt.ts:45-59](../packages/ai-orchestrator/src/prompt.ts) |
| X3 | **Agent-written scripts run as Node with the user's full privileges** (`write_script` + `run_script`), which bypasses the Bash ban. The agent can also `Read` the temp `mcp.json` that holds the API token | S1 | [runs.ts:82-86](../packages/http-api/src/services/runs.ts), [session.ts:50-56](../packages/ai-orchestrator/src/session.ts) |
| X4 | No project-level authorization: one global token; routes trust any `projectId` in the body or query (`/mcp/context`, `/mcp/ask`, `/mcp/bug`, screenshots); `/questions/:qid/answer` doesn't check project | S2 | [agent.ts:113-192](../packages/http-api/src/routes/agent.ts) |
| X5 | Unrestricted host paths: script export writes to any absolute `dir`; `install_app` installs any host path; IPC `open-path` runs `shell.openPath` on any renderer path; `open-trace` spawns Node with a renderer-supplied path | S1 | [qa.ts:200-212](../packages/http-api/src/routes/qa.ts), [main/index.ts:119-130](../apps/desktop/src/main/index.ts) |
| X6 | Agent `Write`/`Edit` (acceptEdits) with `--add-dir` on docs and artifacts can modify uploaded documents and evidence | S1 | [agents.ts:97](../packages/http-api/src/services/agents.ts) |
| X7 | No structured logging (Fastify logger off), no redaction, no audit trail; raw `err.message` returned for 500s; webhook dispatcher logs full URLs | S2 | [server.ts:59,128-133](../packages/http-api/src/server.ts) |
| X8 | Secrets: `safeStorage` falls back to plain text with only a warning; webhook headers, credential documents and the temp `mcp.json` token are plain text; token compared with `!==`; token in query strings for SSE/img | S2 | [main/index.ts:35-44](../apps/desktop/src/main/index.ts) |
| X9 | Webhooks and Jira `baseUrl`: any URL (http allowed, no SSRF guard, no HMAC signing, no timeout); Jira token can be sent to an arbitrary host | S2 | [system.ts:17,71-74](../packages/http-api/src/routes/system.ts), [dispatcher.ts](../packages/webhooks/src/dispatcher.ts) |
| X10 | Uploads: client-supplied MIME echoed back as Content-Type; no magic-byte check; size checked after full base64 decode; no limits on mammoth (zip bomb) | S2 | [projects.ts:95-125](../packages/http-api/src/routes/projects.ts) |
| X11 | `web_goto` accepts any URL including `file:` and internal hosts | S2 | [web.ts:41-44](../packages/http-api/src/routes/web.ts) |
| X12 | `/api/v1/events` SSE broadcasts every project's events with no filter | S3 | [server.ts:145-150](../packages/http-api/src/server.ts) |
| X13 | Electron: no `will-navigate` guard, no permission request handler; `setWindowOpenHandler` opens any http(s) URL externally | S3 | [main/index.ts:91-95](../apps/desktop/src/main/index.ts) |
| X14 | `mirror.ts` spawns `scrcpy` with an unvalidated device id from the URL | S2 | [mirror.ts:60](../packages/http-api/src/routes/mirror.ts) |

## 9. Agent and orchestration (S2)

| # | Finding | Evidence |
|---|---|---|
| A1 | One agent, no specialist roles, no task board, no independent validation | [agents.ts](../packages/http-api/src/services/agents.ts) |
| A2 | Resume race: two quick replies to an ended session can spawn two Claude processes (`live` is set after `await spawn`) | [agents.ts:135-149](../packages/http-api/src/services/agents.ts) |
| A3 | QuestionBroker state is in memory; after a restart, pending questions 404 and the MCP tool throws; the `answered` map is never pruned | [questions.ts:29-30](../packages/http-api/src/services/questions.ts) |
| A4 | `select_device` changes only the MCP process's local variable; a resumed session reverts to `session.deviceId` | [tools.ts:359-362](../packages/mcp-server/src/tools.ts) |
| A5 | `entity` AgentEvent is declared and consumed by the UI but never emitted | [shared/index.ts:288-302](../packages/shared/src/index.ts) |
| A6 | Healing limit (3 rounds) and "don't weaken assertions" are prompt-only rules | [skills.ts](../packages/ai-orchestrator/src/skills.ts) |

**Uncommitted work in progress** (dual app + web panel support, `run_script` polling and 409 reattach, SSE CORS
header fix, live `act()` wait, UI surface tabs). It type-checks and its tests pass. **It should be committed
before V2 work starts**, so V2 changes are reviewable on their own.

## 10. UI (S2)

Present: Projects, Studio (mirror, agent, inspector, logs), Build audit, Test cases, Bugs, Scripts, Runs, Devices,
Settings, Setup wizard, command palette.

Missing V2 screens: Requirements and traceability matrix, Coverage dashboard, Test plan/suites, Execution
dashboard and queue, Visual review, Reports, Analytics, Device matrix, Environments and test data, Schedules,
Notification center.

Reusable foundation: Tailwind v4 tokens with dark/light themes, `ui/index.tsx` components (Button, Field, Tabs,
Dialog, Badge, PageHeader, EmptyState, toasts, confirm), home-grown query cache with SSE invalidation.

## 11. Documentation debt

- [docs-site architecture](../docs-site/docs/reference/architecture.md) is stale: it lists 14 MCP tools and
  packages that no longer exist (`figma-diff`, `report-store`), and localStorage persistence that has moved to the server.
- [docs/ARCHITECTURE.md](ARCHITECTURE.md) (written 2026-11-05) is accurate for V1.

## 12. Gap → phase mapping

| Gap ids | Phase |
|---|---|
| R1–R10, E1–E4, E6–E9, E12, D1–D2, D6–D8, X1–X8, X10–X11, A2–A3, persistence | **1 – Foundation** |
| iOS, API engine, visual, Firefox/WebKit | **2 – Platform expansion** |
| A1, A4–A6, R10 (independent validation), exploration, healing records | **3 – AI** |
| a11y, performance, network, device matrix, schedules, analytics, notifications | **4 – Advanced QA** |
| E5, E10–E11, E13–E16, X9, X12–X14, build script, missing tsconfigs | Spread across phases as hardening items (listed in the roadmap) |
