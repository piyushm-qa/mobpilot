# MobPilot — Architecture

MobPilot is an Electron desktop app for QA on **Android and iOS apps** and **websites**. A QA agent, run on
Claude Code or on OpenAI's Codex, reads project documents, asks clarifying questions, writes test cases, generates and runs
Appium (WebdriverIO) or Playwright scripts, heals failures and files bugs. Every action the agent
takes goes through MobPilot's own MCP server, which calls MobPilot's local HTTP API.

## At a glance

| Item | Count | Where it is defined |
|---|---|---|
| AI agents | **1** (MobPilot QA agent, a headless Claude Code process or a `codex app-server` process) | [packages/ai-orchestrator/src/session.ts](../packages/ai-orchestrator/src/session.ts), [packages/ai-orchestrator/src/codex/session.ts](../packages/ai-orchestrator/src/codex/session.ts), [packages/http-api/src/services/agents.ts](../packages/http-api/src/services/agents.ts) |
| Agents with their own model | **15** (one per kind of session, a team's lead and members, helpers); default Claude models | [packages/shared/src/agents.ts](../packages/shared/src/agents.ts), Settings → Agent |
| Agent session modes | **5** (`kickoff`, `explore`, `generate`, `heal`, `chat`) | [packages/ai-orchestrator/src/prompt.ts](../packages/ai-orchestrator/src/prompt.ts) |
| Skills | **6** | [packages/ai-orchestrator/src/skills.ts](../packages/ai-orchestrator/src/skills.ts) |
| Claude subagents (`.claude/agents/*.md`) | **0** defined | Claude Code's own helpers can run inside an agent (read-only by rule); the orchestrator records them |
| Orchestrator | **1** service | [packages/http-api/src/services/orchestrator.ts](../packages/http-api/src/services/orchestrator.ts), team runs in [teams.ts](../packages/http-api/src/services/teams.ts) |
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
                   or ──spawn──► codex app-server (JSON-RPC lines over stdio; see 4.3)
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
| [@mobpilot/ai-orchestrator](../packages/ai-orchestrator/) | Spawns Claude CLI or `codex app-server` (`src/codex/`), builds args/system prompt/run prompt, writes skills into the workspace, turns either program's output into the same `AgentEvent`s | shared |
| [@mobpilot/mcp-server](../packages/mcp-server/) | MCP stdio server exposing the 30 `mcp__mobpilot__*` tools; bundled to `dist/bundle.mjs` | @modelcontextprotocol/sdk, zod |
| [@mobpilot/core-engine](../packages/core-engine/) | `DeviceEngine` (ADB; routes iPhone UDIDs to `IosEngine`), `DeviceWatcher`, UI-tree parsing, locator ranking, logcat, metrics, AVD control, screen recorder. `IosEngine` (`src/ios/`): go-ios runner, WebDriverAgent client reached through Apple's USB service (`usbmux.ts`, no port opened on this computer), iOS screen source, syslog, provisioning-profile checks, iOS 17+ userspace tunnel | fast-xml-parser |
| [@mobpilot/appium-runner](../packages/appium-runner/) | Manages the Appium server, writes script files, runs WebdriverIO specs, exports Appium projects | shared |
| [@mobpilot/web-runner](../packages/web-runner/) | `LiveBrowser` (Playwright browser the agent drives), Playwright Test runs, project export | playwright |
| [@mobpilot/build-audit](../packages/build-audit/) | Static APK and IPA audit: parses ZIP (including ZIP64), AXML manifest, ARSC, DEX, ELF; for an IPA, Info.plist, the embedded provisioning profile, Mach-O headers, entitlements, the privacy manifest and bundled frameworks; checks SDKs, permissions, endpoints, secrets against Google Play / Android / Apple policies | shared |
| [@mobpilot/store](../packages/store/) | File-based persistence (JSON + NDJSON, per-key locks). No database, no native modules | shared |
| [@mobpilot/integrations](../packages/integrations/) | File bugs to Jira and ClickUp | shared |
| [@mobpilot/webhooks](../packages/webhooks/) | `EventBus`, webhook subscriptions and dispatcher | shared |
| [@mobpilot/doctor](../packages/doctor/) | Environment checks and fixes: Java, Android SDK, Claude CLI (and finding Codex: `findCodexBin`), Playwright browsers; for iPhones, go-ios, Apple's USB service, a trusted iPhone and WebDriverAgent | shared |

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

There is **one** agent: the **MobPilot QA agent**. It runs on one of two programs: the Claude Code CLI run
headless (the default), or OpenAI's Codex (`codex app-server`). Both get the same brief, guides and MobPilot tools,
and their output becomes the same `AgentEvent`s, so the rest of MobPilot does not care which one runs.
MobPilot does not define Claude subagents (`.claude/agents/`); specialised behaviour comes from
**session modes** and **skills** instead.

**Which program and model.** Every kind of agent has its own choice (`settings.agents`, Settings → Agent),
grouped as Research, Writing, Testing, and Chat and teams. Defaults are Claude models: Opus 5.5, and Sonnet 5.5
for Generate scripts. Helpers (Claude Code's sub-agents) can only be Claude models. A session saves its program
and model when it starts (`Session.harness`, `Session.model`). Both can change from its next message
(`PUT /api/v1/projects/:pid/sessions/:sid/model`): a model of the same program takes the conversation over, and one
of the other program carries it on in a new conversation there, from a summary (4.7). Sessions from before this was saved run on
Claude Code. `GET /api/v1/agents/models` says whether each program can run agents (cached for a minute) and which
models the first ready Codex account offers. A start on a program that can't run (not found, Codex older than
0.174.0, no account signed in, every account at its limit) is refused with the reason (503) before anything is
saved. Each program runs on a list of accounts, in the user's order (4.6).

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
5. User replies go to the process's stdin (Codex: `turn/steer` into the running turn, else `turn/start`). If
   the process has ended, the session is resumed with `--resume <claudeSessionId>` (Codex: `thread/resume`
   with the thread id, the same settings as a new thread; a thread archived in the Codex app is unarchived
   first, since Codex resumes no archived thread).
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

### 4.3 Codex configuration ([codex/config.ts](../packages/ai-orchestrator/src/codex/config.ts), [codex/session.ts](../packages/ai-orchestrator/src/codex/session.ts))

| Setting | Value |
|---|---|
| Process | `codex app-server`, JSON-RPC lines over stdio. Codex 0.174.0 or newer; an older or unreadable version runs no agents |
| Thread | `approvalPolicy: never`, `sandbox: read-only`, `environments: []` on `thread/start` and every `turn/start`; the brief and the guide index as developer instructions |
| Tools | MobPilot's MCP server only (`required: true`); the user's own Codex tool servers switched off by name; code mode off; shell, file, image, browser, web search, apps, plugins, hooks, memories and sub-agents off |
| Secrets | `MOBPILOT_TOKEN` reaches the tool server by name (`env_vars`): it is in no config, argument, message or log |
| Requests from Codex | approvals and tool sign-in prompts declined; anything else refused |
| Tripwire | a finished command or file change, or any web search, image generation or sub-agent item, stops the session |
| Reading | `read_file`, a MobPilot tool only Codex agents get: the two guides and this project's protected document copies, nothing else (`GET /api/v1/mcp/read`); PDFs as text, read in a worker with a time limit |
| Cost | Codex reports tokens only; MobPilot works out the cost at OpenAI's API prices (`CODEX_MODELS`). A model without a known price is counted in tokens and never shown as free |
| Model switch | from the next turn (`turn/start` with `model`); a model a turn names stays on, so going back to Codex's default names the default |

### 4.4 Session modes (5)

The mode only changes the brief in the first prompt. Same agent, same tools, same skills.

| Mode | UI entry point | Brief |
|---|---|---|
| `kickoff` | Agent panel → "Kickoff & test plan" | Read all documents, ask clarifying questions, propose a test plan, get approval, save test cases, then continue into automation |
| `explore` | Agent panel → "Explore & generate" | Explore the app/site, record test cases, generate and run scripts, report bugs |
| `generate` | Agent panel → "Automate test cases" | Write and run scripts for existing test cases only |
| `heal` | Scripts view / Runs view → Heal | Diagnose a failing run, propose fixes for approval, re-run, report product bugs instead of weakening assertions |
| `chat` | Agent panel → "Ask the agent" | Free-form request |

---

### 4.5 Orchestrator and team runs

Every agent goes through the **orchestrator** ([orchestrator.ts](../packages/http-api/src/services/orchestrator.ts)):

- **Limits.** At most N agents work at once, overall and per project (Settings → Orchestrator). Over the
  limit, a team member waits (`queued`); anything else is refused with a 409 that says where to raise it.
- **Locks.** A working agent holds its phone (`device:<id>`) and portals (`web:<project>:<tab>`). A second
  agent on the same phone or portal is refused or queued. Locks are released between turns.
- **Telemetry and problems.** Every event updates the agent's step, cost, tokens, tool errors and helpers,
  saved on the session (`stats`, `issues`). Problems: error, tools not connected, waiting for the user,
  stuck, failing tool calls, interrupted by a restart, waiting for a slot, overdue hand-off, helper drove
  the screen.
- **Restart.** Sessions still working when MobPilot closed become `interrupted`; a message resumes them.
- **Tree.** `GET /api/v1/orchestrator` serves Settings → Orchestrator: projects → team runs or single
  agents → leads and members → helpers.

**Team runs** ([teams.ts](../packages/http-api/src/services/teams.ts)) split testing by surface (each web
portal, and the phone). A **lead** session plans and follows (no device or browser tools); one **member**
session per surface tests at the same time. Members hand checks that need another surface to its member
(`send_handoff`, `get_handoffs`, `answer_handoff`); hand-offs are stored per team
(`teams/<id>.handoffs.ndjson`), redacted, size-limited and shown to the other agent as untrusted data.
Regression and retest passes split the same way without a lead: the queue gives each member its share.

**One browser per portal.** Each project portal has its own live browser (and agent-browser session), so
sign-ins never mix and two agents can drive two portals at once
([live.ts](../packages/web-runner/src/live.ts), [web-portals.ts](../packages/http-api/src/services/web-portals.ts)).

**Claude Code helpers** (sub-agents) stream their steps with `parent_tool_use_id`; MobPilot shows them inside
their Agent call and counts them per agent. The guide allows them for reading only.

### 4.6 Accounts and the fallback order

Each program runs agents on a list of accounts, in the user's order (Settings → Agent → Accounts,
`settings.agentAccounts`). Until the user changes it, the list is this PC's own sign-in (`~/.claude`, `~/.codex`),
so nothing changes for a user who adds no account
([services/accounts.ts](../packages/http-api/src/services/accounts.ts),
[accounts.ts](../packages/ai-orchestrator/src/accounts.ts), [account-env.ts](../packages/ai-orchestrator/src/account-env.ts)).

| Kind | Added with | Its sign-in is kept |
|---|---|---|
| This PC's sign-in | nothing: first on the list until the user takes it off. MobPilot never signs in or out there | in the program's own folder |
| Browser sign-in | ChatGPT: a one-time code shown in MobPilot (`account/login/start` with `chatgptDeviceCode`), or a sign-in link. Claude: `claude auth login --claudeai` or `--console`; a code the page shows instead of coming back is pasted into MobPilot | in the account's folder, `<userData>/agent-accounts/<id>`, run as `CODEX_HOME` / `CLAUDE_CONFIG_DIR`. Codex keeps it encrypted, with the key in Windows Credential Manager (`cli_auth_credentials_store = "keyring"`); Claude Code keeps it in the folder |
| Key | an OpenAI API key, which Codex signs in with; an Anthropic API key or a `claude setup-token` token | Codex: as a browser sign-in. Claude Code: `safeStorage` (secret `account:<id>`), given to the agent in `ANTHROPIC_API_KEY` or `CLAUDE_CODE_OAUTH_TOKEN` |

- **Starting** (`pickAccount`): of the accounts that are signed in (or not checked yet) and not at their limit, the
  one the program's strategy gives (`settings.agentAccounts.strategy`, `PUT /agents/accounts/strategy`):
  - *In order* (the default): the first in the list.
  - *Take turns*: the next after the account the last new conversation started on, round the list (kept in memory).
  - *Most left*: the lowest use of its tightest limit (`usedPercent`). An account not used yet counts as unused; an
    API key, billed by use, counts as full, so it comes after the plans. Ties go by the list.

  A conversation stays on its own account while that can go on, whatever the strategy (moving costs it its cached
  context). The session saves the account (`Session.accountId`). An added account's agent gets none of the PC's key variables
  (`ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN`, `OPENAI_API_KEY`, …), so the account picked is the one billed.
- **Limits.** Claude Code: a `rate_limit_event` with status `rejected` and its `resetsAt`, or a result that says the
  limit or credit ran out. Codex: the turn error `usageLimitExceeded` or a spend-limit code, with the reset from
  `account/rateLimits/updated`. The account is marked until its reset (15 minutes when the provider gives no
  time), in settings, so a restart remembers it. "Try now" clears the mark.
- **Hand-over.** When the turn ends, the process is retired, as for a model switch. The conversation's file is
  hard-linked into the next account's folder at the same place (copied across drives), and the next account
  resumes it by id: Claude Code `projects/<project>/<id>.jsonl` and what it keeps beside it, Codex
  `sessions/…/rollout-…-<id>.jsonl` (Codex 0.177 refuses `thread/resume` by a path outside its folder). The
  conversation shows an `account` event ("Personal reached its 5-hour limit (resets 3:10 PM). Carrying on with
  Work.") and the agent gets a short message to carry on where it stopped. Program and model stay the same.
- **Signed out**, at the start or mid-way: the same, to the next account.
- **None free.** The agent stops with an `account` event that gives the first reset. Starts and replies are refused
  (503) with that time, before the message is kept.
- **Removed.** An added account is signed out and its key or sign-in deleted. Its folder stays while it holds
  conversations, which carry on with another account. Taking this PC's sign-in off the list signs nothing out.
- **Status.** `GET /agents/accounts` asks the programs (`account/read` and `account/rateLimits/read`;
  `claude auth status --json`) and keeps the answers for a minute, the list's for five; `?fresh=1` asks again.
- **Live use.** While agents work, the programs report each account's windows: Claude Code's `rate_limit_event`
  carries `unifiedWindows.five_hour` / `seven_day` (`utilization` 0–1, from the API's `anthropic-ratelimit-unified-*`
  headers; Claude Code 2.1.33x marks the field internal, so it is read defensively), Codex sends
  `account/rateLimits/updated`. Both become a `usage` event that `AgentManager` hands to the accounts and never stores.
  The list shows, per window, the newest of what was said (`usage`, `usageAt`); a window past its reset shows as 0%.
  API keys report none. Settings → Agent reads the list every 5 seconds while shown.
- **Plan limits without an agent.** For Claude plans and tokens (not API keys) MobPilot runs `claude -p /usage
  --output-format json`, which Claude Code answers itself (`local_command: "usage"`, no model turn, no quota) with
  "Current session: 64% used · … · resets Dec 14, 6:50pm (Asia/Kolkata)", "Current week (all models): …" and one line
  per model week ("Current week (Fable)"). `parseClaudeUsage` reads them; reset times are turned from the printed zone
  into ISO times. It runs in the background when the list is read (kept five minutes, one at a time) and on "Test".
  Only Claude Code 2.1.335 or later is asked (`CLAUDE_USAGE_SINCE`): an older one could pass "/usage" to the model.
  A Claude Code that answers with a model turn after all is never asked again in that run.
- **Test** (`POST /agents/accounts/:id/test`, a button per account, and right after an account is added): asks the
  program again whether the account is signed in and reads its limits (`/usage`, or Codex's rate limits). No quota.
- **Limits reset by themselves.** A mark ends at the provider's reset time. Also, when a check that began after the
  mark was set finds every limit below 100%, the mark is cleared at once.
- **Running.** Each account shows how many agents work on a turn on it now (`running`, from `AgentManager`); agents
  between turns or waiting for the user don't count.
- **Another device.** The sign-in can happen on another computer or phone. ChatGPT's one-time code works in any
  browser. Claude Code prints its manual link (redirect `platform.claude.com/oauth/code/callback`), whose page shows a
  code after the sign-in; it is pasted back into MobPilot. The dialog copies a message with the link (and the ChatGPT
  code). Claude Code also opens its automatic link on this PC, which can't be turned off.
- **One sign-in at a time per program**, as ChatGPT's link sign-in listens on Codex's fixed port 1455.
- **Names, not emails.** Conversations, events, logs and the Orchestrator (`node.account`) name the account. Its
  email shows in Settings → Agent only.
- Conversations on added Codex accounts don't appear in the Codex app's history.

Routes: `GET /agents/accounts`; `POST /agents/accounts/sign-in`, then `GET`/`DELETE …/sign-in/:id` and
`POST …/sign-in/:id/code`; `POST /agents/accounts/key`; `POST /agents/accounts/pc`; `PUT /agents/accounts/order`;
`PUT /agents/accounts/strategy`; `POST /agents/accounts/:id/test`;
`PATCH`/`DELETE /agents/accounts/:id`. Keys and codes travel in request bodies only; no answer holds more of a key
than its last 4 characters.

### 4.7 Hand-overs: a conversation carried over to another program

A conversation can move to the other program, or start again on its own program, without losing its thread
([services/handover.ts](../packages/http-api/src/services/handover.ts),
[shared/handover.ts](../packages/shared/src/handover.ts)). The new conversation never gets the old one's whole
context. A long conversation would not fit a smaller window: 500K tokens on Opus 5.5 is more than the 258K of
GPT-6 Luna. Most of it is also screenshots, screen trees and logs that are out of date by then. The new agent gets
three things instead:

1. **A summary sized for its model** (`handoverBrief`), after the session's opening brief.
   - Size: 10% of the new model's context window, at least 12K and at most 40K tokens. Tokens are estimated at 3
     characters each, which errs on the large side.
   - The window is the one the program last reported for that model (Claude Code: `modelUsage[].contextWindow`;
     Codex: `modelContextWindow`). Otherwise it is MobPilot's own figure (Claude models: 1M), otherwise 200K.
   - It is filled in this order, each part within its share: the old model's own note; every message the agent was
     given (the goal and the latest ones when not all fit, with the lines of the rest); the user's answers to its
     questions; where it stopped (its last 3 replies, the last error); its to-do list; what the session saved (test
     cases, bugs and scripts, from the store); the first lines of its earlier replies; its tool calls (how many of
     each, and the last 20).
   - It ends with the message the new agent answers first.
2. **The whole conversation as a file** (`conversation.txt`): every message, reply, tool call and question, with
   numbered lines. Tool results are cut to 2,000 characters, and pictures are left out. Claude Code searches it with
   Grep and Read; Codex uses `read_file`, whose `find` option lists the lines that contain a word.
3. **The saved work**, through its tools (`get_test_cases`, `get_bugs`).

The files are written read-only to `sessions/<id>.handover/` beside the session's log, with one `brief-<n>.md` per
move. They are added to the new agent's readable folders and deleted with the session. Trust:
[SECURITY_ARCHITECTURE.md §3.z](SECURITY_ARCHITECTURE.md).

**When a conversation moves**

- **By choice.** The model menu at the top of a conversation lists both programs. Choosing a model of the other
  program saves it as `Session.handoverTo`, and the conversation moves with its next message, never in the middle
  of a turn. A conversation that never got going just changes program. If no account of the new program is free,
  the message is refused (503) and nothing changes.
- **At a limit.** When no account of the program is free, the stop note offers "Carry on with another model" or
  "Wait". Carrying on (`POST …/sessions/:sid/carry-on`) saves the model and sends "Carry on from where you stopped."
  A team run's lead offers "Move the whole run" (`POST /api/v1/orchestrator/teams/:pid/:tid/move`). Every agent of
  the run that a limit stopped moves to the chosen model, members first and then the lead, each with its own
  summary. Agents of the run still queued on that program start on the chosen model.
- **Too long.** A program can refuse a turn as too long for the model's context window: Claude Code ends it with
  "Prompt is too long", Codex with `contextWindowExceeded`. MobPilot then asks the program to shrink the
  conversation once (`/compact`; `thread/compact/start`) and sends the message again. If it still does not fit, or
  the shrink fails, the conversation carries on in a new one, on the same program and model, from a summary. Each
  shrink shows as a line with the sizes before and after, including the ones a program does by itself.

**The old model's note.** A move by choice, while the old program can still answer, first gives the old model one
more turn. A fixed prompt asks for a hand-over note of at most 400 words, in plain text, without tools. Meanwhile the
conversation says "Moving to Opus 5.5 on Claude Code. GPT-6.1 Sol writes its hand-over note first." The note goes
first in the summary. After 3 minutes, or if the turn fails, the move goes on without it. A move at a limit has no
note: the summary is MobPilot's alone, built without any model.

**After the move**

- The old process is let go and its open questions are cancelled.
- The session saves its new program and model, and drops its old conversation id and account. The old conversation
  stays in its program, untouched. Moving back later is another hand-over.
- The conversation shows one line, for example "Moved from GPT-6.1 Sol on Codex to Opus 5.5 on Claude Code. It got
  GPT-6.1 Sol's own note and a 22K-token summary and can look up the rest of the conversation." Its "See what it
  got" opens the summary (`GET …/sessions/:sid/handovers/:n`).
- The `handover` event records the two sides, why (`chosen`, `limit`, `too-long`), the summary's tokens and number,
  and whether the old model wrote a note.

Not built: a fallback model per agent that moves by itself.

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
| `start_recording` / `stop_recording` | Screen recording (Android MP4 / browser WebM; not on an iPhone yet) for motion bugs. One nobody stops is ended and saved by itself (see [Screen recordings](#screen-recordings)) |
| `write_script` | Save an Appium (WDIO) or Playwright script as a file map |
| `run_script` | Run a script and return per-test results |
| `screenshot` | Capture the device or browser screen |
| `get_logs` | Android logcat, the iPhone's system log, or browser console / page errors / failed requests |

**Web (4)**: `web_snapshot`, `web_goto`, `web_act`, `web_nav`. The browser keeps one tab per project URL
(`projectWebTabs`); every web tool, and the web side of `screenshot`, `get_logs`, `measure_performance`,
the recording tools and `report_bug`, takes an optional `tab` key and switches to that tab first.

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
| [accounts.ts](../packages/http-api/src/routes/accounts.ts) | Agent accounts (4.6) | `/agents/accounts`, `/agents/accounts/sign-in`, `/agents/accounts/key`, `/agents/accounts/order` |
| [qa.ts](../packages/http-api/src/routes/qa.ts) | Test cases, bugs, scripts, runs, artifacts | `/testcases`, `/testcases.csv`, `/bugs/:id/file`, `/scripts/:id/run`, `/scripts/:id/export`, `/runs/:id/stream`, `/runs/:id/report` |
| [devices.ts](../packages/http-api/src/routes/devices.ts) | Android devices and iPhones | `/devices/:id/ui-tree`, `/check-locator`, `/input`, `/alert`, `/recording`, `/apps`, `/metrics`, `/emulators` |
| [ios.ts](../packages/http-api/src/routes/ios.ts) | iPhone setup | `/ios/profile` (preview a picked provisioning profile), `/ios/wda/install` (install WebDriverAgent) |
| [web.ts](../packages/http-api/src/routes/web.ts) | Live browser | `/web/:pid/goto`, `/act`, `/snapshot`, `/console`, `/recording` |
| [audits.ts](../packages/http-api/src/routes/audits.ts) | Build audits | `/projects/:id/audits`, `/audits/:aid/report.md`, `/findings/:fid` |
| [mirror.ts](../packages/http-api/src/routes/mirror.ts) | Device mirror | `/mirror/status` (scrcpy in an external window) |
| [system.ts](../packages/http-api/src/routes/system.ts) | System | `/health`, `/system/doctor`, `/system/fix/:id`, `/settings`, `/integrations/:system/test`, `/webhooks` |

### Screen recordings

[recordings.ts](../packages/http-api/src/services/recordings.ts) records a phone with `adb shell screenrecord` and a web
portal with Playwright's screencast, for 3 minutes at most. A recording is never left on and never thrown away. One that
nobody stops is ended and saved when:

- the agent that started it stops working: its turn ends, it reaches a usage limit with no other account to carry on, it
  fails, or the user stops it. It goes on while the agent waits for an answer. A recording the user started is left alone.
- it reaches the limit, the phone ends it, its browser or page is closed, or MobPilot is closed.

Each phone recording has a file of its own on the phone, removed only after its video is in the project. A video that
can't be copied (unplugged phone, lost Wi-Fi) stays there and is saved when the phone is connected again, also under
another address, or with "Save recording" in the Studio. `workspace/recordings.json` lists the videos that are on a phone
now, so a crash or a power cut loses none. Stop gives the same video whether the recording is running, being saved, or was
just saved by itself. The Studio lists them under Saved recordings, next to Record.

---

## 8. Storage

`@mobpilot/store` keeps everything as files under the Electron `userData` folder. No database and
no native modules, so packaged builds work everywhere.

```
<userData>/
├── settings.json
├── agent-accounts/<id>/           # an added account's Claude Code or Codex folder (4.6); agents can't read it
├── workspace/                     # agent cwd
│   ├── CLAUDE.md
│   ├── recordings.json            # phone recordings not copied to this PC yet (7, "Screen recordings")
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
