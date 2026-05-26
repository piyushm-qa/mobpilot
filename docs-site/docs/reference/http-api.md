---
sidebar_position: 4
---

# HTTP API Reference

Localhost-only Fastify API on `http://127.0.0.1:8686`. Same surface backs the
UI and the MCP server.

Base path: `/api/v1`

## Health + status

| Method | Path | Returns |
|---|---|---|
| GET | `/health` | `{ status: "ok" }` |
| GET | `/agent/status` | `{ configured: boolean, activeSessions: number }` |
| GET | `/figma/status` | `{ configured: boolean }` |
| GET | `/mirror/status` | `{ active: string[] }` (deviceIds with active scrcpy mirrors) |

## Devices

| Method | Path | Body | Description |
|---|---|---|---|
| GET | `/devices` | — | List all connected devices |
| GET | `/devices/:id` | — | Get one device by serial |
| POST | `/devices/:id/bridge` | — | Start automation bridge |
| DELETE | `/devices/:id/bridge` | — | Stop bridge |
| GET | `/devices/:id/screenshot` | — | PNG bytes (used by the live mirror) |
| GET | `/devices/:id/ui-tree` | — | Current UI hierarchy as JSON |
| POST | `/devices/:id/input` | `InputCommand` | Tap / swipe / type / key |
| GET | `/devices/:id/apps` | — | List installed apps |
| POST | `/devices/:id/apps` | `{ apkPath }` | Install APK |
| DELETE | `/devices/:id/apps/:pkg` | — | Uninstall app |
| POST | `/devices/:id/mirror` | `{ title? }` | Spawn scrcpy mirror (external window) |
| DELETE | `/devices/:id/mirror` | — | Stop scrcpy |

`InputCommand` is one of:
```ts
{ action: 'tap',   x: number, y: number }
{ action: 'swipe', from: Point, to: Point, durationMs?: number }
{ action: 'text',  text: string }
{ action: 'key',   key: string }   // e.g. "HOME", "BACK", "APP_SWITCH"
```

## Emulators

| Method | Path | Body |
|---|---|---|
| GET | `/emulators` | — |
| POST | `/emulators` | `{ name }` (AVD name to launch) |

## DSL execution

| Method | Path | Body |
|---|---|---|
| POST | `/dsl/execute` | `{ deviceId, script }` — script is a [DSL](dsl) object |

Returns a `RunResult` with per-step pass/fail trace.

## Agent runs (SSE)

| Method | Path | Body | Returns |
|---|---|---|---|
| POST | `/agent/run` | `{ goal: string }` | SSE stream of `AgentEvent` |
| POST | `/agent/reply` | `{ sessionId, text }` | `{ delivered: true }` |
| DELETE | `/agent/sessions/:sessionId` | — | Kills the Claude subprocess |

The first SSE frame is `{ kind: 'session', sessionId }` so the client can route
replies to the right session.

`AgentEvent` kinds:
- `init` — `{ kind: 'init', sessionId }`
- `text` — `{ kind: 'text', text }`
- `tool_use` — `{ kind: 'tool_use', toolName, input }`
- `tool_result` — `{ kind: 'tool_result', isError, text, images? }`
- `result` — `{ kind: 'result', isError, summary }`
- `unknown` — fallback for unrecognized stream-json frames

## Figma

| Method | Path | Returns |
|---|---|---|
| GET | `/figma/files/:key/frames` | All top-level frames in a file |
| GET | `/figma/files/:key/flows` | Frames grouped by SECTION (a "flow") |
| GET | `/figma/files/:key/nodes/:nodeId/image` | PNG of one Figma node |
| POST | `/visual-diff` | Run a pixel diff |

`POST /visual-diff` body:
```json
{
  "deviceId": "192.168.1.97:45755",
  "reference": { "kind": "figma", "fileKey": "...", "nodeId": "551:7290" }
}
```
Returns `{ width, height, mismatchPixels, mismatchRatio, diffImageBase64 }`.

## Files

| Method | Path | Query |
|---|---|---|
| GET | `/files` | `?path={absolutePath}` |

Returns the file with an image MIME type for png/jpg/gif/webp, or
`application/octet-stream`. Used by the bug list to render attachment
screenshots inline.

## Projects (server-side store)

The HTTP API has its own JSON-file `ProjectStore` (separate from the
renderer's `localStorage` projects).

| Method | Path | Description |
|---|---|---|
| GET | `/projects` | List on-disk projects |
| POST | `/projects` | Create one |
| GET | `/projects/:id` | Get details |
| POST | `/projects/:id/tests/:name/run` | Run a saved `.mob` test |

## Live streams (SSE)

| Path | Stream of |
|---|---|
| `/events` | All device-bus events |
| `/devices/:id/logs?level=&tag=` | Filtered logcat |
| `/devices/:id/metrics?package=` | CPU/memory samples |

## Webhooks (optional)

| Method | Path |
|---|---|
| GET | `/webhooks` |
| POST | `/webhooks` |
| DELETE | `/webhooks/:id` |

Configured but the UI no longer exposes a webhook manager (removed from
Settings in favor of the per-project QA customization).
