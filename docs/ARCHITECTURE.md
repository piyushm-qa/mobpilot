# MobPilot — Architecture

MobPilot is an Electron desktop app for QA on **Android and iOS apps** and **websites**. A Claude Code agent
reads project documents, asks clarifying questions, writes test cases, generates and runs
Appium (WebdriverIO) or Playwright scripts, heals failures and files bugs. Every action the agent
takes goes through MobPilot's own MCP server, which calls MobPilot's local HTTP API.

## At a glance

| Item | Count | Where it is defined |
|---|---|---|
| AI agents | **1** (MobPilot QA agent, a headless Claude Code process) | [packages/ai-orchestrator/src/session.ts](../packages/ai-orchestrator/src/session.ts), [packages/http-api/src/services/agents.ts](../packages/http-api/src/services/agents.ts) |
| Agent session modes | **5** (`kickoff`, `explore`, `generate`, `heal`, `chat`) | [packages/ai-orchestrator/src/prompt.ts](../packages/ai-orchestrator/src/prompt.ts) |
| Skills | **6** | [packages/ai-orchestrator/src/skills.ts](../packages/ai-orchestrator/src/skills.ts) |
| Claude subagents (`.claude/agents/*.md`) | **0** | none are defined |
| MCP tools | **30** (14 shared, 4 web, 12 Android) | [packages/mcp-server/src/tools.ts](../packages/mcp-server/src/tools.ts) |
| HTTP API endpoints | 100+ under `/api/v1` | [packages/http-api/src/routes/](../packages/http-api/src/routes/) |
| Workspace packages | 12 packages + 1 app | [packages/](../packages/), [apps/desktop/](../apps/desktop/) |

---

## 1. System overview

```
┌──────────────────────────────────────────────────────────────────────────┐
│                        MobPilot desktop (Electron)                        │
│                                                                          │
│  ┌──────────────────────────┐   IPC (dialogs,   ┌──────────────────────┐ │
│  │ Renderer (React + Vite)  │   open path/URL)  │ Main process         │ │
│  │ Studio · Build audit ·   │ ◄───────────────► │ apps/desktop/src/main│ │
│  │ Test cases · Bugs ·      │                   │ starts HTTP API      │ │
│  │ Scripts · Runs · Settings│                   │ (port 8686)          │ │
│  └────────────┬─────────────┘                   └──────────┬───────────┘ │
│               │ fetch + SSE                                │             │
└───────────────┼────────────────────────────────────────────┼─────────────┘
                ▼                                            ▼
      ┌───────────────────────────────────────────────────────────────┐
      │  @mobpilot/http-api  (Fastify, 127.0.0.1:8686, /api/v1/*)      │
      │  routes: projects · agent · qa · devices · web · audits ·      │
      │          mirror · system                                       │
      │  services: AgentManager · QuestionBroker · runs · bugs ·       │
      │            audits · recordings · settings · hub (SSE fan-out)  │
      └──┬──────────┬───────────┬────────────┬───────────┬────────────┘
         │          │           │            │           │
         ▼          ▼           ▼            ▼           ▼
   core-engine  appium-runner  web-runner  build-audit  store (JSON files)
   (ADB, go-ios (Appium +      (Playwright  (APK / IPA   integrations
    + WDA, UI    WebdriverIO    live browser static       (Jira, ClickUp)
    tree, logs,  runs)          + test runs) analysis)    webhooks, doctor
    input, AVD)
         │          │           │
         ▼          ▼           ▼
   Android device / emulator    Chromium
   iPhone over USB

      AgentManager ──spawn──► Claude CLI (headless, stream-json over stdio)
                                   │  cwd = <userData>/workspace
                                   │  loads .claude/skills/* (6 skills)
                                   │  --mcp-config → spawn
                                   ▼
                              @mobpilot/mcp-server (bundle.mjs, stdio)
                                   │  30 tools, thin HTTP client
                                   └────────► http-api :8686 (same backend as the UI)
```

The UI and the agent use the **same HTTP API**. The MCP tools are thin wrappers over it, so
anything the agent does (tap, save a test case, report a bug) shows up in the UI immediately.

---

## 2. Monorepo layout

npm workspaces (`packages/*`, `apps/*`), TypeScript, Vitest.

| Package | Purpose | Main dependencies |
|---|---|---|
| [apps/desktop](../apps/desktop/) | Electron shell (main + preload), React renderer, electron-builder packaging, bundled script runtime (`runtime/`) | all packages via http-api |
| [@mobpilot/shared](../packages/shared/) | Shared types: Project, Session, AgentEvent, TestCase, Bug, Script, Run, BuildAudit, etc. | zod |
| [@mobpilot/http-api](../packages/http-api/) | Fastify server, all REST routes, SSE streams, `AgentManager`, question broker | every other package |
| [@mobpilot/ai-orchestrator](../packages/ai-orchestrator/) | Spawns Claude CLI, builds args/system prompt/run prompt, writes skills into the workspace, parses stream-json events | shared |
| [@mobpilot/mcp-server](../packages/mcp-server/) | MCP stdio server exposing the 30 `mcp__mobpilot__*` tools; bundled to `dist/bundle.mjs` | @modelcontextprotocol/sdk, zod |
| [@mobpilot/core-engine](../packages/core-engine/) | `DeviceEngine` (ADB; routes iPhone UDIDs to `IosEngine`), `DeviceWatcher`, UI-tree parsing, locator ranking, logcat, metrics, AVD control, screen recorder. `IosEngine` (`src/ios/`): go-ios runner, WebDriverAgent client reached through Apple's USB service (`usbmux.ts`, no port opened on this computer), iOS screen source, syslog, provisioning-profile checks, iOS 17+ userspace tunnel | fast-xml-parser |
| [@mobpilot/appium-runner](../packages/appium-runner/) | Manages the Appium server, writes script files, runs WebdriverIO specs, exports Appium projects | shared |
| [@mobpilot/web-runner](../packages/web-runner/) | `LiveBrowser` (Playwright browser the agent drives), Playwright Test runs, project export | playwright |
| [@mobpilot/build-audit](../packages/build-audit/) | Static APK and IPA audit: parses ZIP (including ZIP64), AXML manifest, ARSC, DEX, ELF; for an IPA, Info.plist, the embedded provisioning profile, Mach-O headers, entitlements, the privacy manifest and bundled frameworks; checks SDKs, permissions, endpoints, secrets against Google Play / Android / Apple policies | shared |
| [@mobpilot/store](../packages/store/) | File-based persistence (JSON + NDJSON, per-key locks). No database, no native modules | shared |
| [@mobpilot/integrations](../packages/integrations/) | File bugs to Jira and ClickUp | shared |
| [@mobpilot/webhooks](../packages/webhooks/) | `EventBus`, webhook subscriptions and dispatcher | shared |
| [@mobpilot/doctor](../packages/doctor/) | Environment checks and fixes: Java, Android SDK, Claude CLI, Playwright browsers; for iPhones, go-ios, Apple's USB service, a trusted iPhone and WebDriverAgent | shared |

---

## 3. Desktop app

**Main process** ([apps/desktop/src/main/index.ts](../apps/desktop/src/main/index.ts))
- Starts the HTTP API on port `8686` (falls back to a random port if taken).
- Points the agent at `<userData>/workspace` and the bundled MCP server (`resources/mcp-server/bundle.mjs`
  in production). The MCP server runs on Electron's own binary with `ELECTRON_RUN_AS_NODE=1`,
  so no system Node.js is needed.
- IPC handlers: config, choose file/folder, open path/URL, show in folder, open Playwright trace.
  Secrets are encrypted with Electron `safeStorage`.

**Renderer** ([apps/desktop/src/renderer/](../apps/desktop/src/renderer/)) — React + Zustand + Monaco.

| View | Folder | What it does |
|---|---|---|
| Projects | `features/projects` | Create/edit projects, pick app package or URL, attach documents (SOW, PRD, specs) |
| Studio | `features/studio` | Device/browser mirror, inspector, logs, and the **Agent panel** (start sessions, chat, answer questions, approve plans) |
| Build audit | `features/audit` | APK audit results and finding resolution |
| Test cases | `features/qa/TestCasesView` | Test case list, status, CSV export |
| Bugs | `features/qa/BugsView` | Bug review, evidence, file to Jira/ClickUp |
| Scripts | `features/qa/ScriptsView` | Script editor, run, export, start a **heal** session |
| Runs | `features/runs` | Run history, live output, reports, start a **heal** session |
| Devices / Setup / Settings | `features/devices`, `features/setup`, `features/settings` | Devices and emulators, setup wizard (doctor), settings and integrations |

---

## 4. The AI agent

There is **one** agent: the **MobPilot QA agent**. It is the Claude Code CLI run headless.
MobPilot does not define Claude subagents (`.claude/agents/`); specialised behaviour comes from
**session modes** and **skills** instead.

### 4.1 Lifecycle

1. The user starts a session from the Agent panel (or "Heal" in Scripts/Runs) →
   `POST /api/v1/projects/:pid/sessions`.
2. `AgentManager.start()` ([services/agents.ts](../packages/http-api/src/services/agents.ts)) creates a
   `Session`, builds the first prompt with `buildRunPrompt()` and calls `startAgent()`.
3. `startAgent()` ([session.ts](../packages/ai-orchestrator/src/session.ts)):
   - runs `ensureAgentWorkspace()`, which writes `CLAUDE.md` and the 6 skills to
     `<workspace>/.claude/skills/<name>/SKILL.md` (and removes skills that are no longer shipped);
   - writes a temporary `mcp.json` registering the `mobpilot` MCP server, with session env
     `MOBPILOT_PROJECT_ID`, `MOBPILOT_SESSION_ID`, `MOBPILOT_PLATFORM`, `MOBPILOT_DEVICE_ID`,
     `MOBPILOT_WEB_PANEL`;
   - spawns `claude` with the arguments below.
4. Each stream-json line is parsed into an `AgentEvent`, saved to
   `sessions/<sid>.events.ndjson` and pushed to the UI over SSE
   (`GET /api/v1/projects/:pid/sessions/:sid/stream`).
5. User replies go to the process's stdin. If the process has ended, the session is resumed with
   `--resume <claudeSessionId>`.
6. `ask_user` / `request_approval` block in the MCP server. The `QuestionBroker` shows the question in
   the UI, sets the session to `waiting`, and returns the answer when the user responds
   (`POST /api/v1/questions/:qid/answer`).

### 4.2 Claude CLI configuration ([config.ts](../packages/ai-orchestrator/src/config.ts))

| Setting | Value |
|---|---|
| I/O | `--print --input-format stream-json --output-format stream-json --include-partial-messages` |
| MCP | `--mcp-config <tmp>/mcp.json --strict-mcp-config` (only MobPilot's server) |
| Settings | `--setting-sources project` (ignores the user's global hooks/permissions; still finds workspace skills) |
| Permissions | `--permission-mode acceptEdits` |
| Allowed tools | `mcp__mobpilot__*`, `Read`, `Glob`, `Grep`, `Write`, `Edit`, `TodoWrite`, `Skill` (`Bash` only if `allowBash` is set; `AgentManager` does not set it today) |
| Blocked tools | `AskUserQuestion` (replaced by `ask_user`), `WebSearch`, `WebFetch`, `Bash` |
| Extra read dirs | the project's `docs/files` and `artifacts/files` (`--add-dir`) |
| Timeouts | `MCP_TOOL_TIMEOUT=86400000` so blocking questions don't time out |
| System prompt | appended: "You are the QA agent inside MobPilot…", load `mobpilot-qa-workflow` first, persist work through mobpilot tools |

### 4.3 Session modes (5)

The mode only changes the brief in the first prompt. Same agent, same tools, same skills.

| Mode | UI entry point | Brief |
|---|---|---|
| `kickoff` | Agent panel → "Kickoff & test plan" | Read all documents, ask clarifying questions, propose a test plan, get approval, save test cases, then continue into automation |
| `explore` | Agent panel → "Explore & generate" | Explore the app/site, record test cases, generate and run scripts, report bugs |
| `generate` | Agent panel → "Automate test cases" | Write and run scripts for existing test cases only |
| `heal` | Scripts view / Runs view → Heal | Diagnose a failing run, propose fixes for approval, re-run, report product bugs instead of weakening assertions |
| `chat` | Agent panel → "Ask the agent" | Free-form request |

---

## 5. Guides

The agent has two guide files in `guides/` in its workspace, and the Skill tool is off so no skill list is sent
with each request. The workspace `CLAUDE.md` indexes both files by line number, and the agent reads only the section
a task needs.

- `mobpilot-guide.md`: generated from [packages/ai-orchestrator/src/skills.ts](../packages/ai-orchestrator/src/skills.ts).
  Its sections are in the table below. `mobpilot-qa-workflow` is read at the start of every session.
- `qa-playbook.md`: copied from [.claude/skills/qa-playbook/SKILL.md](../.claude/skills/qa-playbook/SKILL.md), one section per QA topic.

| # | Section | Used for | MCP tools it directs the agent to use |
|---|---|---|---|
| 1 | **mobpilot-qa-workflow** | Master workflow for every session. Phases: 0 Understand (context, documents, Android build audit) → 1 Clarify → 2 Plan & approval → 3 Explore & record test cases (incl. Android app + web panel) → 4 Automate → 5 Report | `get_context`, `get_build_audit`, `resolve_audit_finding`, `ask_user`, `request_approval`, `save_test_cases`, `update_test_case`, `write_script`, `run_script`, `report_bug` |
| 2 | **appium-script-author** | Writing/editing Android scripts: WebdriverIO + TypeScript, Page Object Model, Appium/UiAutomator2, locator priority, waits, file layout | `get_ui_tree`, `check_locator`, `write_script` |
| 3 | **playwright-script-author** | Writing/editing web scripts: Playwright Test + TypeScript, page objects, role-based locators, web-first assertions | `web_snapshot`, `write_script`, `run_script` |
| 4 | **test-case-writer** | Manual-QA standard for test cases: ids, preconditions, test data, atomic steps, expected results, priority, coverage per feature, execution status | `save_test_cases`, `update_test_case` |
| 5 | **bug-reporter** | Defect reporting standard: what is and isn't a bug, highlighting the bug on the screenshot, category, when to record video, all `report_bug` fields | `report_bug`, `get_logs`, `get_ui_tree`, `web_act`, `start_recording`, `stop_recording`, `ask_user` |
| 6 | **locator-healer** | Fixing failing scripts: classify failure (locator / timing / flow change / assertion / environment / product bug), reproduce live, fix, get approval, re-run (max 3 rounds) | `get_ui_tree`, `check_locator`, `web_snapshot`, `request_approval`, `ask_user`, `run_script` (+ `write_script`, `report_bug`) |

### Skills by platform

| Skill | Android | Web |
|---|---|---|
| mobpilot-qa-workflow | ✔ | ✔ |
| appium-script-author | ✔ | — |
| playwright-script-author | — (✔ for the web panel of an Android + web project) | ✔ |
| test-case-writer | ✔ | ✔ |
| bug-reporter | ✔ | ✔ |
| locator-healer | ✔ | ✔ |

### Skills typically loaded per session mode

Claude decides at runtime, so this is the expected pattern, not a hard rule.

| Mode | Skills |
|---|---|
| `kickoff` | mobpilot-qa-workflow, test-case-writer (then the automation skills if it continues) |
| `explore` | mobpilot-qa-workflow, test-case-writer, appium-script-author / playwright-script-author, bug-reporter, locator-healer |
| `generate` | mobpilot-qa-workflow, appium-script-author / playwright-script-author, locator-healer, bug-reporter |
| `heal` | mobpilot-qa-workflow, locator-healer, appium-script-author / playwright-script-author, bug-reporter |
| `chat` | mobpilot-qa-workflow + whichever skill the request needs |

---

## 6. MCP server and tools (30)

[packages/mcp-server](../packages/mcp-server/) is a stdio MCP server named `mobpilot`. It reads the
session scope from env vars and calls the HTTP API ([api-client.ts](../packages/mcp-server/src/api-client.ts)).
The tool set depends on the project platform:

| Project type | Tools exposed |
|---|---|
| Android | 14 shared + 12 Android = **26** |
| Web | 14 shared + 4 web = **18** |
| Android + web/admin panel | all **30** (shared tools take `on: "app" \| "web"`) |

**Shared (14)**

| Tool | Purpose |
|---|---|
| `get_context` | Project, target, documents (file paths to Read), test cases, scripts, recent runs, open bugs |
| `get_build_audit` | Static audit of the installed Android build, or on an iPhone of the `.ipa` chosen in Build audit (returns a notice on web projects) |
| `resolve_audit_finding` | Record the user's decision on an audit finding |
| `ask_user` | Ask the user a question in the UI and wait for the answer |
| `request_approval` | Show a markdown plan and wait for Approve / Request changes |
| `save_test_cases` | Save test cases in a batch (auto-numbers `TC_<MODULE>_<NNN>`) |
| `update_test_case` | Record a test case's execution result |
| `report_bug` | File a bug with screenshot, highlight region, steps, severity, etc. |
| `start_recording` / `stop_recording` | Screen recording (Android MP4 / browser WebM; not on an iPhone yet) for motion bugs |
| `write_script` | Save an Appium (WDIO) or Playwright script as a file map |
| `run_script` | Run a script and return per-test results |
| `screenshot` | Capture the device or browser screen |
| `get_logs` | Android logcat, the iPhone's system log, or browser console / page errors / failed requests |

**Web (4)**: `web_snapshot`, `web_goto`, `web_act`, `web_nav`

**Android (12)**: `list_devices`, `select_device`, `list_emulators`, `start_emulator`, `launch_app`,
`install_app`, `get_ui_tree`, `check_locator`, `tap`, `type_text`, `press_key`, `swipe`

**iPhone**: the device tools above also drive an iPhone (emulators aside; `launch_app` takes the bundle ID,
`install_app` an `.ipa`, and `press_key` has no Back key), plus `handle_alert` to read and answer iOS system
pop-ups such as permission requests.

---

## 7. HTTP API

Fastify on `127.0.0.1:8686`, all routes under `/api/v1`.

| Route file | Area | Examples |
|---|---|---|
| [projects.ts](../packages/http-api/src/routes/projects.ts) | Projects and documents | `/projects`, `/projects/:id/summary`, `/projects/:id/docs` |
| [agent.ts](../packages/http-api/src/routes/agent.ts) | Agent sessions and MCP bridge | `/projects/:pid/sessions`, `/sessions/:sid/messages`, `/sessions/:sid/stream` (SSE), `/questions/:qid/answer`, `/mcp/context`, `/mcp/ask`, `/mcp/bug`, `/mcp/audit` |
| [qa.ts](../packages/http-api/src/routes/qa.ts) | Test cases, bugs, scripts, runs, artifacts | `/testcases`, `/testcases.csv`, `/bugs/:id/file`, `/scripts/:id/run`, `/scripts/:id/export`, `/runs/:id/stream`, `/runs/:id/report` |
| [devices.ts](../packages/http-api/src/routes/devices.ts) | Android devices and iPhones | `/devices/:id/ui-tree`, `/check-locator`, `/input`, `/alert`, `/recording`, `/apps`, `/metrics`, `/emulators` |
| [ios.ts](../packages/http-api/src/routes/ios.ts) | iPhone setup | `/ios/profile` (preview a picked provisioning profile), `/ios/wda/install` (install WebDriverAgent) |
| [web.ts](../packages/http-api/src/routes/web.ts) | Live browser | `/web/:pid/goto`, `/act`, `/snapshot`, `/console`, `/recording` |
| [audits.ts](../packages/http-api/src/routes/audits.ts) | Build audits | `/projects/:id/audits`, `/audits/:aid/report.md`, `/findings/:fid` |
| [mirror.ts](../packages/http-api/src/routes/mirror.ts) | Device mirror | `/mirror/status` (scrcpy in an external window) |
| [system.ts](../packages/http-api/src/routes/system.ts) | System | `/health`, `/system/doctor`, `/system/fix/:id`, `/settings`, `/integrations/:system/test`, `/webhooks` |

---

## 8. Storage

`@mobpilot/store` keeps everything as files under the Electron `userData` folder. No database and
no native modules, so packaged builds work everywhere.

```
<userData>/
├── settings.json
├── workspace/                     # agent cwd
│   ├── CLAUDE.md
│   └── .claude/skills/<skill>/SKILL.md   (6 skills)
└── projects/<projectId>/
    ├── project.json
    ├── testcases/   bugs/   scripts/   runs/   audits/   sessions/   docs/   artifacts/
    ├── sessions/<sid>.events.ndjson      # full agent event log
    ├── sessions/<sid>.images/            # screenshots from the agent's tool results (the log keeps file names only)
    ├── docs/files/                        # uploaded documents (+ extracted .txt)
    ├── artifacts/files/                   # screenshots, videos, traces, logs, reports
    └── work/<name>/                       # materialised script projects for runs
```

---

## 9. Typical end-to-end flow (Android)

1. User creates a project, attaches a PRD, connects a device.
2. Agent panel → **Kickoff**. Claude loads `mobpilot-qa-workflow`, calls `get_context`, reads the
   PRD, runs `get_build_audit`, asks questions with `ask_user`.
3. It proposes a test plan with `request_approval`; after approval, saves cases with
   `save_test_cases` (`test-case-writer`).
4. It explores with `get_ui_tree` / `tap` / `type_text`, then writes a WDIO script with
   `write_script` (`appium-script-author`) and runs it with `run_script` (appium-runner → Appium → device).
5. Failures are fixed via `locator-healer`; product defects go through `report_bug` (`bug-reporter`).
6. Test cases, scripts, runs and bugs appear live in the UI. Bugs can be filed to Jira or ClickUp,
   and webhooks fire on events.
