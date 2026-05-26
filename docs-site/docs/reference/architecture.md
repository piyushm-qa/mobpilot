---
sidebar_position: 1
---

# Architecture

A 60-second mental model of how MobPilot fits together.

## Component diagram

```
┌─────────────────────────────────────────────────────────────────┐
│                         MobPilot (Electron)                      │
│                                                                  │
│  ┌──────────────────┐         ┌─────────────────────────────┐   │
│  │   Renderer       │ ◄────►  │   Main process              │   │
│  │   (React + TS)   │   IPC   │   - HTTP API on :8686       │   │
│  │   Studio / Bugs  │         │   - DeviceEngine            │   │
│  │   Test Cases     │         │   - Spawns Claude CLI       │   │
│  └──────────────────┘         └─────────┬───────────────────┘   │
│                                          │                       │
└──────────────────────────────────────────┼───────────────────────┘
                                           │ spawn
                          ┌────────────────▼──────────────────┐
                          │   Claude CLI (headless)            │
                          │   --mcp-config (mobpilot)          │
                          │   stream-json over stdio           │
                          └────────────┬────────────────────────┘
                                       │ spawn
                          ┌────────────▼─────────────┐
                          │   MCP server (bundle.mjs) │
                          │   - 14 tools              │
                          │   - HTTP client of :8686  │
                          └────────────┬──────────────┘
                                       │ HTTP
                          ┌────────────▼──────────────┐
                          │   MobPilot HTTP API        │
                          │   (Fastify on :8686)       │
                          └────────────┬──────────────┘
                                       │ adb
                          ┌────────────▼──────────────┐
                          │   Android device           │
                          └────────────────────────────┘
```

## Why 4 layers

1. **Renderer ↔ Main** — Electron split. Renderer is React UI; main process
   hosts the device/HTTP plumbing. Communicate via IPC for window control
   and via the HTTP API for everything else (so the same surface works for
   future remote clients).

2. **Main ↔ Claude CLI** — Spawned headless with `--print --output-format stream-json`
   so events flow line-by-line. The orchestrator (`@mobpilot/ai-orchestrator`)
   keeps stdin open to support mid-run replies.

3. **Claude CLI ↔ MCP server** — `--mcp-config` points at a per-run JSON file
   that says "spawn this MCP server". MobPilot ships a **bundled** server
   (`bundle.mjs`, 939KB self-contained via esbuild) so there's no node_modules
   dependency. Spawned via the packaged Electron binary + `ELECTRON_RUN_AS_NODE=1`
   so no system Node is required.

4. **MCP server ↔ HTTP API** — The MCP tools are thin shims over the local
   HTTP API on `127.0.0.1:8686`. This way the same backend serves both the
   agent (via MCP) and the UI (via direct fetch).

## Packages (monorepo)

| Package | Lives in | Purpose |
|---|---|---|
| `@mobpilot/shared` | `packages/shared/` | Shared types + zod schemas (DSL, predicates) |
| `@mobpilot/core-engine` | `packages/core-engine/` | `DeviceEngine` (ADB orchestration), `DslEngine`, `ProjectStore`, `DeviceWatcher` |
| `@mobpilot/http-api` | `packages/http-api/` | Fastify server, all REST routes, SSE feed, agent + mirror endpoints |
| `@mobpilot/mcp-server` | `packages/mcp-server/` | The MCP stdio server with 14 tools, bundled to `dist/bundle.mjs` |
| `@mobpilot/ai-orchestrator` | `packages/ai-orchestrator/` | Spawns Claude CLI, parses stream-json, returns event generators |
| `@mobpilot/figma-diff` | `packages/figma-diff/` | FigmaClient + pixelmatch + auto-resize |
| `@mobpilot/report-store` | `packages/report-store/` | JSON-file persistence for run reports |
| `@mobpilot/webhooks` | `packages/webhooks/` | EventBus + webhook dispatcher (unused in the UI but still exposed) |
| `apps/desktop` | `apps/desktop/` | The Electron shell + React renderer + electron-builder config |

## Storage

| Persisted thing | Where |
|---|---|
| Projects | `localStorage` → `mobpilot.projects.v1` |
| Sessions (per project) | `localStorage` → `mobpilot.sessions.{projectId}` |
| Manual bugs (per project) | `localStorage` → `mobpilot.bugs.{projectId}` |
| Panel widths | `localStorage` → `mobpilot.studio.figmaWidth` / `mobpilot.studio.agentWidth` |
| Figma token + config | `~/.config/MobPilot/mobpilot.json` |
| Run reports (server) | `app.getPath('userData')/runs/` (one JSON per run) |

## Why no database

Zero native modules is a deliberate constraint. No SQLite, no LevelDB, no
better-sqlite3. Just JSON files + localStorage. Means:

- Packaged builds work cross-platform without compile steps for native deps.
- Users can copy/move/inspect storage with `cat`/`vim`.
- electron-builder packaging stays fast.

## Real-time data flow during a run

```
1. User clicks Run                              [renderer]
2. POST /api/v1/agent/run { goal }              [renderer → HTTP API]
3. Spawn Claude CLI                             [server]
4. Claude reads goal, spawns MCP server         [Claude]
5. Agent emits text + tool_use events           [Claude → server]
6. Server forwards over SSE                     [server → renderer]
7. Renderer:
   - parseBugs() / parseTestCases() re-run on each event
   - tool_result with images render inline in Agent tab
   - Bugs / Test Cases tabs update counts
   - Session store appends every event (throttled localStorage write)
8. User types reply in agent panel              [renderer]
9. POST /api/v1/agent/reply { sessionId, text } [renderer → HTTP API]
10. Server writes new user message to Claude stdin
11. Claude continues with new context
```
