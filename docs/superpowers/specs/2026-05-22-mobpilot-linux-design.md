# MobPilot — Linux Mobile-Test Studio — Design Spec

- **Date:** 2026-05-22
- **Status:** Approved design — ready for implementation planning
- **Working name:** MobPilot (renameable)
- **Author:** Tushar Pankhaniya

---

## 1. Overview

MobPilot is a Linux desktop application that replicates the
[MobAI](https://mobai.run/docs/) mobile device-automation platform and uses the
**Claude Code CLI** as its embedded AI testing agent. It lets a team test mobile
applications across the **design, development, QA, and deployment** stages from
a single Linux desktop app.

### 1.1 Goals

- Feature parity with MobAI for **Android** (devices and emulators).
- Use the Claude CLI as the AI agent that drives device automation.
- Provide MCP (Model Context Protocol) integration equivalent to `mobai-mcp`.
- Ship as a native Linux desktop app (`.deb` / `.AppImage` / `.rpm`).

### 1.2 Non-goals (v1)

- **iOS automation.** MobAI's iOS bridge is WebDriverAgent, which needs Xcode
  (macOS-only). iOS is dropped for v1; the API-seam architecture leaves room for
  a future remote-macOS bridge.
- A hosted/cloud service. MobPilot is a local desktop app only.

---

## 2. Background — MobAI analysis

MobAI is a mobile device-automation platform with four layers:

1. **Desktop app** running a local REST API on `127.0.0.1:8686` at `/api/v1`.
2. **On-device bridge** — Accessibility Service (Android) / WebDriverAgent (iOS),
   auto-initialized on first API call.
3. **DSL engine** — JSON test scripts (`.mob` files): versioned steps, actions,
   predicates, assertions, failure strategies.
4. **MCP server** (`mobai-mcp`, Node/TypeScript, Apache-2.0) exposing ~15 tools,
   with `execute_dsl` as the workhorse so Claude Code / Cursor drive devices.

Documented MobAI features: screenshots + UI tree, gestures, app
install/launch/kill, OCR (Apple Vision, iOS), web automation (Chrome DevTools /
WebInspector), an autonomous `/agent/run` endpoint (agent types: `toolagent`,
`hierarchical`, `classic`), performance metrics (CPU/mem/FPS/battery via SSE),
log streaming, webhooks, port forwarding, and a `.mob` test-project workflow.

`mobai-mcp` tools observed: `list_devices`, `get_device`, `start_bridge`,
`stop_bridge`, `get_screenshot`, `save_screenshot`, `list_apps`, `install_app`,
`uninstall_app`, `debug_app`, `execute_dsl`, `test_get_active`,
`test_list_projects`, `test_run`.

---

## 3. Scope decisions

| Decision | Choice | Rationale |
|---|---|---|
| Platform support | **Android only (v1)** | iOS UI automation requires macOS/Xcode |
| GUI framework | **Electron + React + TypeScript** | One language end-to-end; reuses MCP/Node ecosystem |
| Design-stage testing | **Figma integration + visual diff** | Pull design frames, diff live screens against them |
| Deliverable | Spec → plan → **full build** | Build the app end-to-end across all phases |

---

## 4. System architecture

The `127.0.0.1:8686` HTTP + SSE API is the single contract. The Electron UI, the
MCP server, and any future CI daemon are all **clients** of it. This mirrors
MobAI and keeps every layer independently testable.

```
┌─────────────────────────────────────────────────────────────┐
│  Electron Desktop App                                        │
│  ┌─────────────────┐         ┌──────────────────────────┐    │
│  │ React Renderer  │◀──IPC──▶│ Main Process             │    │
│  │ (9 views)       │         │  • AI Orchestrator       │    │
│  └─────────────────┘         │  • Core HTTP API :8686   │    │
│                              │  • Device Engine         │    │
│                              │  • DSL Engine            │    │
│                              │  • Figma + Visual Diff   │    │
│                              └──────────┬───────────────┘    │
└──────────────────────────────────────────┼──────────────────┘
              spawns                        │ REST + SSE
       ┌──────▼─────────┐          ┌────────▼─────────┐
       │  Claude CLI    │◀──stdio─▶│  MCP Server      │
       │  (headless,    │   MCP    │  (mobpilot-mcp,  │
       │  stream-json)  │          │  HTTP client)    │
       └────────────────┘          └────────┬─────────┘
                                            │ HTTP :8686
                                   ┌────────▼─────────┐
                                   │  Device Engine   │──ADB──▶ 📱 Android
                                   └──────────────────┘         devices /
                                                                emulators
```

### 4.1 Components

| # | Component | Responsibility | Depends on |
|---|---|---|---|
| 1 | **Device Engine** | ADB orchestration: discovery, screenshot, UI tree, gestures, app mgmt, logcat, metrics, CDP web automation, OCR | `appium-adb`, ADB, `tesseract.js`, `chrome-remote-interface` |
| 2 | **DSL Engine** | Parse + execute `.mob` JSON scripts: actions, predicates, assertions, failure strategies | Device Engine, `ajv` (schema) |
| 3 | **Core HTTP API** | Fastify server `:8686/api/v1`, REST + SSE | Device Engine, DSL Engine |
| 4 | **MCP Server** | Standalone publishable Node package `mobpilot-mcp`; thin HTTP client of `:8686` | `@modelcontextprotocol/sdk` |
| 5 | **AI Orchestrator** | Spawn `claude` CLI headless, parse `stream-json`, manage sessions | Claude Code CLI |
| 6 | **Electron App** | Main process hosts 1–5 & 7; React renderer renders the UI | Electron, React |
| 7 | **Figma + Visual Diff** | Pull Figma frames; `pixelmatch` diff vs live screenshots | Figma REST API, `pixelmatch`, `pngjs` |
| 8 | **Reporting Store** | `better-sqlite3` run history; HTML/JSON export; analytics | `better-sqlite3` |

Each component is a workspace package with a typed public interface and unit
tests; internals can change without breaking consumers.

---

## 5. Component specifications

### 5.1 Device Engine (`packages/core-engine`)

ADB-backed Android automation. Public interface:

```ts
interface DeviceEngine {
  listDevices(): Promise<Device[]>;
  getDevice(id: string): Promise<Device>;
  startBridge(id: string): Promise<BridgeStatus>;   // installs/launches UIAutomator helper
  stopBridge(id: string): Promise<void>;
  screenshot(id: string, opts?: { quality?: 'low' | 'full' }): Promise<Buffer>;
  uiTree(id: string): Promise<UiNode>;              // uiautomator dump → parsed XML
  tap(id: string, x: number, y: number): Promise<void>;
  swipe(id: string, from: Point, to: Point, ms?: number): Promise<void>;
  inputText(id: string, text: string): Promise<void>;
  pressKey(id: string, key: KeyCode): Promise<void>;
  listApps(id: string): Promise<AppInfo[]>;
  installApp(id: string, apkPath: string): Promise<void>;
  uninstallApp(id: string, pkg: string): Promise<void>;
  launchApp(id: string, pkg: string): Promise<void>;
  killApp(id: string, pkg: string): Promise<void>;
  streamLogcat(id: string, filter: LogFilter): AsyncIterable<LogLine>;
  streamMetrics(id: string, pkg?: string): AsyncIterable<MetricSample>;
  ocr(image: Buffer): Promise<OcrResult[]>;          // tesseract.js
  webContexts(id: string): Promise<WebContext[]>;    // CDP via adb forward
  setLocation(id: string, lat: number, lon: number): Promise<void>;
  forwardPort(id: string, local: number, remote: number): Promise<void>;
}
```

Implementation notes:
- **UI tree:** `adb exec-out uiautomator dump /dev/tty` → XML → normalized `UiNode`
  tree with `text`, `resource-id`, `class`, `content-desc`, `bounds`, `clickable`.
- **Gestures:** `adb shell input tap|swipe|text|keyevent`.
- **Screenshot:** `adb exec-out screencap -p`; low-quality variant downscaled for
  LLM token economy.
- **Metrics:** `dumpsys cpuinfo`, `dumpsys meminfo <pkg>`, `dumpsys gfxinfo <pkg>`
  (FPS + jank from frame timings), `dumpsys batterystats`.
- **AVD manager:** wraps `emulator -list-avds` and `emulator @<name>` to
  launch/stop emulators from the app.
- **OCR:** Tesseract.js substitutes the iOS-only Apple Vision OCR — used as a
  fallback when the accessibility tree lacks text.

### 5.2 DSL Engine (`packages/core-engine`, `dsl/` module)

See §7 for the DSL schema. Executor walks `steps[]`, resolves predicates against
the live UI tree, runs each action through the Device Engine, evaluates
assertions, and applies the step's failure strategy. Emits a `StepResult[]`
trace (status, screenshot, timing, error) for reporting.

### 5.3 Core HTTP API (`packages/http-api`)

Fastify. See §8 for endpoints. SSE channels for `logs`, `metrics`, `events`.
Binds `127.0.0.1` only. Auto-starts the bridge on first device call.

### 5.4 MCP Server (`packages/mcp-server`)

Standalone, publishable as `mobpilot-mcp`, runnable via `npx`. Pure HTTP client
of `:8686`. See §9 for the tool list. Installed into Claude with:

```
claude mcp add mobpilot -- npx -y mobpilot-mcp
```

### 5.5 AI Orchestrator (`packages/ai-orchestrator`)

Manages Claude CLI subprocesses. See §6.

### 5.6 Figma + Visual Diff (`packages/figma-diff`)

- `pullFrames(fileKey, nodeIds)` → PNG renders via Figma REST
  (`GET /v1/images/:key`).
- `diff(reference, actual)` → `pixelmatch` → `{ mismatchPixels, ratio, diffPng }`.
- A design reference can also be a plain uploaded image (no Figma key required).

### 5.7 Reporting Store (`packages/shared` + `apps/desktop`)

`better-sqlite3` schema: `projects`, `suites`, `test_cases`, `runs`,
`run_steps`, `metrics_samples`, `diff_results`. HTML report rendered from a
template; JSON export is the raw run record.

---

## 6. Claude CLI integration

The AI Orchestrator drives Claude Code's CLI in **headless streaming mode**:

```bash
claude --print \
       --output-format stream-json --input-format stream-json --verbose \
       --mcp-config <generated-mcp.json> \
       --permission-mode acceptEdits \
       --allowedTools "mcp__mobpilot__*,Read,Write,Glob,Grep"
```

- A temp `mcp.json` is generated each session pointing at `mobpilot-mcp` (which
  itself targets `:8686`).
- The user's testing goal is fed as a `stream-json` user message.
- The orchestrator parses the event stream: `system/init`, `assistant` (with
  `tool_use` blocks), `user` (with `tool_result` blocks), `result`.
- Parsed events are forwarded over IPC to the renderer as a live agent transcript.
- Sessions resume with `--resume <session-id>` for multi-turn conversations.

**Three agent modes:**

| Mode | Behaviour |
|---|---|
| **Conversational** | User chats a goal; Claude calls MCP tools live; UI shows transcript + mirrored screen |
| **Autonomous authoring** | Claude explores the app and writes `.mob` files to the project |
| **Suite runner** | Saved `.mob` suites run deterministically via the DSL Engine **without** the LLM; Claude is invoked only to triage failures |

The Settings view validates the Claude CLI: resolves the binary path, runs
`claude --version`, and checks authentication, with a setup wizard on failure.

---

## 7. DSL specification (`.mob` files)

A `.mob` file is a JSON object. Schema (validated with `ajv`):

```jsonc
{
  "version": 1,
  "name": "login flow",
  "params": { "username": "demo" },          // substitutable via ${param}
  "steps": [
    { "action": "open_app", "package": "com.example.app" },
    { "action": "tap", "predicate": { "text": "Sign in" } },
    { "action": "type", "predicate": { "resourceId": "user" }, "text": "${username}" },
    { "action": "tap", "predicate": { "contentDesc": "submit" },
      "onFailure": { "strategy": "retry", "max": 3, "backoffMs": 500 } },
    { "action": "assert_exists", "predicate": { "textContains": "Dashboard" } }
  ]
}
```

**Actions:** `open_app`, `kill_app`, `tap`, `double_tap`, `long_press`, `swipe`,
`scroll`, `drag`, `type`, `press_key`, `select_web_context`, `execute_js`,
`if_exists` (conditional branch), `wait_for`, `delay`, `capture` (UI tree /
screenshot / OCR), `assert_exists`, `assert_count`, `assert_screen_changed`,
`assert_text`.

**Predicates:** `text` (exact), `textContains`, `textRegex`, `resourceId`,
`class`/`type`, `contentDesc`, `visible`, `enabled`, `bounds` hint, plus spatial
relations (`rightOf`, `below`, …).

**Failure strategies:** `abort` (default), `skip`, `retry` (with `max` +
`backoffMs` exponential backoff), `replan` (hand the failing step to Claude),
`user` (pause and request manual intervention).

---

## 8. HTTP API specification (`:8686/api/v1`)

| Method | Path | Purpose |
|---|---|---|
| GET | `/devices` | list devices/emulators |
| GET | `/devices/:id` | device detail |
| POST | `/devices/:id/bridge` | start bridge |
| DELETE | `/devices/:id/bridge` | stop bridge |
| GET | `/devices/:id/screenshot` | screenshot (`?quality=low\|full`) |
| GET | `/devices/:id/ui-tree` | UI tree |
| POST | `/devices/:id/input` | tap / swipe / type / key |
| GET | `/devices/:id/apps` | installed apps |
| POST | `/devices/:id/apps` | install APK |
| DELETE | `/devices/:id/apps/:pkg` | uninstall |
| POST | `/devices/:id/apps/:pkg/launch` | launch / debug |
| POST | `/dsl/execute` | run a `.mob` script, return `StepResult[]` |
| GET | `/projects` | test projects |
| POST | `/projects/:id/tests/:name/run` | run a `.mob` case |
| GET | `/devices/:id/logs` (SSE) | logcat stream |
| GET | `/devices/:id/metrics` (SSE) | metrics stream |
| GET | `/events` (SSE) | device connect/disconnect, bridge up/down |
| POST | `/webhooks` | register a webhook |
| GET/POST | `/emulators` | list / launch AVDs |

SSE events carry ISO-8601 timestamp, device id, platform, name. Webhook delivery
retries up to 4× with exponential backoff.

---

## 9. MCP server specification

`mobpilot-mcp` exposes these tools (parity with `mobai-mcp` + Linux extras):

`list_devices`, `get_device`, `start_bridge`, `stop_bridge`, `get_screenshot`
(low-quality), `save_screenshot` (full PNG), `list_apps`, `install_app`,
`uninstall_app`, `debug_app`, **`execute_dsl`** (primary — runs tap/type/swipe/
observe/assert/web/metrics), `test_get_active`, `test_list_projects`,
`test_run`, `list_emulators`, `start_emulator`.

`execute_dsl` accepts the §7 JSON and returns the `StepResult[]` trace plus an
optional screenshot, exactly as MobAI batches interaction through one tool.

---

## 10. Data flow

**Live agent test:**
```
User goal → IPC → AI Orchestrator → Claude CLI (stream-json)
  → tool_use(execute_dsl) → MCP Server → HTTP POST :8686/dsl/execute
  → DSL Engine → Device Engine → ADB → 📱
  → StepResult[] back up the chain → tool_result → Claude
  → assistant text → IPC → Renderer transcript
```

**Background streams:** Device Engine → SSE (`logs`, `metrics`, `events`) →
HTTP API → IPC → renderer dashboards.

**Reporting:** every run's `StepResult[]`, screenshots, metric samples, and diff
results are written to SQLite → Results view + HTML/JSON export.

---

## 11. Feature parity map

| MobAI feature | MobPilot (Linux) implementation |
|---|---|
| Device control, screenshots, UI tree | ADB `screencap`, `uiautomator dump`, `input` |
| App install/launch/kill, `debug_app` | `adb install`, `pm`, `am`, logcat-attached launch |
| OCR (Apple Vision, iOS) | **Tesseract.js** on screenshots |
| Web automation (WebInspector/CDP) | Chrome DevTools Protocol over `adb forward` |
| `/agent/run` (toolagent/hierarchical/classic) | Claude CLI orchestrator (conversational / authoring / runner) |
| DSL `.mob` scripts + test projects | DSL Engine + project manager + `test_run` |
| Performance metrics (SSE) | `dumpsys` cpuinfo/meminfo/gfxinfo/batterystats → SSE |
| Log streaming (SSE, filters) | `adb logcat` + filters → SSE |
| Webhooks (retry/backoff) | Webhook dispatcher, 4 events, exponential backoff |
| Port forwarding | `adb forward` / `reverse` |
| MCP server | `mobpilot-mcp` package |
| iOS bridge / `ios-builder` | **Dropped v1** (macOS-only) |

**New for Linux / enhancements:** built-in AVD emulator manager, Figma
integration + visual regression, SQLite-backed report dashboard & analytics,
Gradle APK-build trigger for the deployment stage, headless CI daemon (roadmap).

---

## 12. UI/UX specification — 9 views

**Devices · Agent/Live Test · Test Editor · Suites & Runs · Results · Design ·
Metrics · Logs · Settings**

Primary **Agent / Live Test** view:

```
┌─ MobPilot ──────────────────────────[Pixel_7_API_34 ▾]─[● Bridge]─┐
│ Devices │ ▸Agent │ Editor │ Suites │ Results │ Design │ Metrics │…│
├──────────────────────────────┬────────────────────────────────────┤
│  AGENT TRANSCRIPT            │   LIVE DEVICE          ┌──────────┐ │
│ ┌──────────────────────────┐ │  ┌──────────────────┐ │ TOOL LOG │ │
│ │ 🧑 Test the login flow   │ │  │                  │ │ ✔ tap    │ │
│ │ 🤖 Launching app…        │ │  │   [mirrored      │ │ ✔ type   │ │
│ │   ▸ execute_dsl tap·@Sign│ │  │    screen]       │ │ ⏳ assert │ │
│ │ 🤖 Asserting dashboard…  │ │  │                  │ │          │ │
│ └──────────────────────────┘ │  └──────────────────┘ │          │ │
│ [ Type a testing goal…    ▶] │  Conversational ▾      └──────────┘ │
├──────────────────────────────┴────────────────────────────────────┤
│ logcat ▸ … │ FPS 58 │ CPU 12% │ MEM 240MB                          │
└────────────────────────────────────────────────────────────────────┘
```

| View | Contents |
|---|---|
| **Devices** | Connected devices/emulators, bridge status, AVD launch/stop |
| **Agent / Live Test** | Claude transcript + mirrored device + tool-call timeline; mode selector |
| **Test Editor** | Monaco editor for `.mob` files with DSL autocomplete + run button |
| **Suites & Runs** | Test projects, suites, run history table |
| **Results** | Per-run detail: steps, screenshots, assertions, logs, metric graphs |
| **Design** | Figma frames beside live screenshots with diff overlay |
| **Metrics** | Live CPU / mem / FPS / battery dashboard (Recharts) |
| **Logs** | Live logcat viewer with process/severity/tag/text filters |
| **Settings** | Claude CLI path + auth wizard, MCP config, webhooks, Figma token |

**Interaction model:** the user states a testing goal in natural language; Claude
drives the device through MCP tools; the transcript shows reasoning, the tool log
shows each DSL action, and the mirrored screen updates live. In suite-runner mode
the LLM is bypassed and the DSL Engine executes deterministically.

---

## 13. Tech stack & dependencies

| Layer | Choice |
|---|---|
| Shell | Electron + `electron-builder` (`.deb` / `.AppImage` / `.rpm`) |
| Renderer | React + TypeScript + Vite |
| UI kit | Tailwind CSS + shadcn/ui (Radix) |
| State | Zustand |
| Editor | Monaco |
| Charts | Recharts |
| HTTP API | Fastify |
| Storage | `better-sqlite3` |
| MCP | `@modelcontextprotocol/sdk` |
| ADB | `appium-adb` (thin wrapper around ADB) |
| OCR | `tesseract.js` |
| Web automation | `chrome-remote-interface` |
| Visual diff | `pixelmatch` + `pngjs` |
| Schema validation | `ajv` |
| Figma | Figma REST API |
| Testing | Vitest (units) + Playwright (Electron e2e) |

**System prerequisites:** Android `platform-tools` (ADB) on `PATH`; Claude Code
CLI installed and authenticated; Node.js 18+ for development.

---

## 14. File structure — npm-workspaces monorepo

```
mobpilot/
├─ package.json                 # workspaces root
├─ apps/
│  └─ desktop/                   # Electron app
│     ├─ src/main/               # main process: hosts API, engine, orchestrator
│     ├─ src/preload/            # contextBridge IPC surface
│     └─ src/renderer/           # React UI — 9 views
├─ packages/
│  ├─ core-engine/               # Device Engine + DSL Engine
│  ├─ http-api/                  # Fastify :8686 server + SSE
│  ├─ mcp-server/                # mobpilot-mcp (publishable)
│  ├─ ai-orchestrator/           # Claude CLI process manager
│  ├─ figma-diff/                # Figma pull + visual diff
│  └─ shared/                    # types, DSL JSON schema, SQLite layer
├─ docs/
└─ electron-builder.yml
```

---

## 15. Configuration files

`package.json` (root, workspaces):
```json
{
  "name": "mobpilot",
  "private": true,
  "workspaces": ["apps/*", "packages/*"],
  "scripts": {
    "dev": "npm -w apps/desktop run dev",
    "build": "npm run -ws --if-present build",
    "test": "vitest run",
    "package": "electron-builder"
  }
}
```

`electron-builder.yml`:
```yaml
appId: run.mobpilot.app
productName: MobPilot
directories: { output: dist }
linux:
  target: [AppImage, deb, rpm]
  category: Development
files: ["apps/desktop/dist/**", "packages/*/dist/**"]
```

Generated `mcp.json` for the Claude CLI:
```json
{
  "mcpServers": {
    "mobpilot": { "command": "node",
      "args": ["packages/mcp-server/dist/index.js"],
      "env": { "MOBPILOT_API": "http://127.0.0.1:8686" } }
  }
}
```

---

## 16. Key code snippets

**Device Engine — UI tree:**
```ts
async uiTree(id: string): Promise<UiNode> {
  const xml = await this.adb.shell(id, 'uiautomator dump /dev/tty');
  return normalize(parseXml(xml));   // → { text, resourceId, bounds, clickable, children }
}
```

**MCP Server — `execute_dsl` tool:**
```ts
server.tool('execute_dsl', 'Run a .mob DSL script on a device',
  { deviceId: z.string(), script: dslSchema },
  async ({ deviceId, script }) => {
    const res = await fetch(`${API}/api/v1/dsl/execute`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ deviceId, script }),
    });
    return { content: [{ type: 'text', text: JSON.stringify(await res.json()) }] };
  });
```

**AI Orchestrator — spawn Claude CLI and stream events:**
```ts
const proc = spawn('claude', [
  '--print', '--output-format', 'stream-json', '--input-format', 'stream-json',
  '--verbose', '--mcp-config', mcpConfigPath,
  '--permission-mode', 'acceptEdits',
  '--allowedTools', 'mcp__mobpilot__*,Read,Write',
]);
proc.stdin.write(JSON.stringify({ type: 'user',
  message: { role: 'user', content: goal } }) + '\n');
readline.createInterface({ input: proc.stdout })
  .on('line', l => emit(JSON.parse(l)));   // → IPC → renderer transcript
```

**DSL Engine — failure strategy:**
```ts
async function runStep(step: Step, ctx: Ctx): Promise<StepResult> {
  const fs = step.onFailure ?? { strategy: 'abort' };
  for (let attempt = 0; ; attempt++) {
    try { return await exec(step, ctx); }
    catch (err) {
      if (fs.strategy === 'retry' && attempt < fs.max) {
        await delay(fs.backoffMs * 2 ** attempt); continue;
      }
      if (fs.strategy === 'skip') return { step, status: 'skipped', err };
      if (fs.strategy === 'replan') return ctx.replan(step, err);
      throw err;   // abort
    }
  }
}
```

---

## 17. Error handling

- **ADB errors** are typed (`DeviceOffline`, `AppNotFound`, `AdbTimeout`) and
  surfaced per DSL step in the run trace.
- **Device disconnect mid-test** triggers the step's failure strategy; `events`
  SSE notifies the UI.
- **Claude CLI missing / unauthenticated** → Settings setup wizard; orchestrator
  refuses to start a session.
- **MCP server crash** → orchestrator restarts it once and surfaces the error.
- **SSE drops** auto-reconnect with exponential backoff.

---

## 18. Testing strategy

- **Vitest units:** DSL parser/executor, predicate matching, API route handlers,
  visual-diff math.
- **Integration:** Device Engine tested against a CI Android emulator
  (`platform-tools` + headless AVD).
- **E2E:** Playwright drives the Electron app for the core view flows.
- **Dogfooding:** MobPilot's own release pipeline runs a `.mob` smoke suite
  against a sample app.

---

## 19. Build & packaging

```bash
npm install                 # install workspaces
npm run build               # build all packages + renderer
npm run package             # electron-builder → dist/*.AppImage|.deb|.rpm
```

The MCP server is also published independently to npm as `mobpilot-mcp` so it can
be added to any Claude client with `claude mcp add mobpilot -- npx -y mobpilot-mcp`.

---

## 20. Implementation roadmap — 8 phases

| Phase | Deliverable |
|---|---|
| **0** | Monorepo scaffold, Electron+React skeleton, build pipeline, shared types |
| **1** | Device Engine (ADB): discovery, screenshot, UI tree, gestures, app mgmt + Devices view + AVD manager |
| **2** | Core HTTP API `:8686` + SSE (logs, metrics, events) |
| **3** | DSL Engine (`.mob` parser/executor) + Test Editor + Suites & Runs views |
| **4** | MCP Server + AI Orchestrator (Claude CLI) + Agent/Live Test view |
| **5** | Reporting (SQLite) + Results, Metrics, Logs views |
| **6** | Figma integration + visual diff + Design view |
| **7** | Webhooks, port forwarding, packaging (`.deb`/`.AppImage`/`.rpm`), polish |

Each phase produces a runnable build and its own tests.

---

## 21. Future work (post-v1)

- Headless **CI daemon** — run the core engine + API without Electron for
  pipeline use.
- **iOS support** via a remote-macOS WebDriverAgent bridge.
- Gradle APK-build trigger fully wired into a deployment-stage release gate.
- Multi-device parallel test execution.
