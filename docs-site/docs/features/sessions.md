---
sidebar_position: 7
---

# Sessions

A **session** = one agent run. Each session captures the full transcript,
the flow tested, the package, the device, and any manually-added bugs. You
can have many sessions per project — one per flow, or one per QA pass.

## Why sessions exist

A single project usually has multiple flows worth testing (Onboarding, Login,
Checkout, Settings). Each run produces its own transcript + bugs. Sessions
let you switch between them without losing history.

## Where they live

Sessions persist per-project in `localStorage` under
`mobpilot.sessions.{projectId}`. Schema:

```ts
interface QASession {
  id: string;
  projectId: string;
  name: string;           // auto-generated, user-renameable
  nameLocked?: boolean;   // true once user manually renamed
  flowName?: string;      // e.g. "Onboarding Screens"
  flowId?: string;
  packageName?: string;
  deviceId?: string;
  startedAt: number;
  endedAt?: number;
  events: AgentEvent[];   // full transcript
  manualBugs: ParsedBug[];
}
```

Writes are **throttled** (every 5 events) to avoid hammering `localStorage`.
If quota is exceeded, the oldest sessions are auto-trimmed.

## Session picker (header)

Top-right of the studio header — a chip with a `History` icon and the active
session's name. Click to open the dropdown:

```
┌────────────────────────────────────────────┐
│  + New session                             │
├────────────────────────────────────────────┤
│  ✓ Onboarding · checking signup screens    │
│      flow · Onboarding · 87 events · 5m ago│
│                                            │
│    Forgot password QA - run #2             │
│      flow · Forgot Password · 142 events   │
│                                            │
│    Login regression after auth refactor    │
│      flow · Login · 60 events · 2d ago     │
└────────────────────────────────────────────┘
```

| Action | How |
|---|---|
| **Switch session** | Click any row → studio store resets, transcript re-plays |
| **Start a new session** | Click `+ New session` → live agent is killed, view clears |
| **Rename** | Hover any row → ✏️ icon → inline edit → Enter to save |
| **Delete** | Hover any row → 🗑 icon (with confirm) |

## Auto-naming

When a run starts, the session name is initially something like
*"Onboarding Screens · 5/26/2026, 10:14 PM"*.

The moment the agent emits its **first text or result event**, MobPilot
extracts the first meaningful line and uses it as the title:

> "I'll test the onboarding flow with valid credentials, then probe the back button."

becomes:

> *I'll test the onboarding flow with valid credentials, then probe…*

Capped at 60 chars. Auto-naming runs **once per session** — won't churn the
name as the agent emits more text.

## Manual rename wins

The moment you rename a session manually (✏️ icon), the schema flips
`nameLocked: true`. From then on, auto-naming **never overrides** your name.

## Switching sessions

Clicking a session in the dropdown:

1. **Hard-stops** any in-flight run (client SSE abort + backend Claude kill)
2. **Resets** the local studio store
3. **Replays every event** from the picked session — the transcript repopulates
4. Bug board + test case board automatically re-parse from the loaded text
5. The active tab resets to **Agent**

You can flip between an in-progress and a historical session freely without
killing the wrong one (only the active run is stopped).

## Cleaning up

To clear all sessions for a project, delete each one from the dropdown (🗑
icon on hover). Or wipe the `localStorage` key directly:

```js
// In DevTools console of MobPilot:
localStorage.removeItem('mobpilot.sessions.<projectId>');
```

## Background "ghost" runs — fully prevented

The session lifecycle guarantees no ghost runs:

- **Run twice** → first run is hard-stopped before the second starts
- **Switch session** → live run killed first
- **New session** → live run killed first
- **Back to Projects** → cleanup hook kills the run
- **Close MobPilot** → server's `onClose` hook kills every live session
- **Reload renderer** → SSE socket closes → server's `raw.on('close')`
  handler kills the Claude subprocess

You can't accidentally leave Claude burning tokens in the background.
