---
sidebar_position: 4
---

# Agent Panel

The brain of MobPilot. The Agent panel runs Claude as a QA tester, streams the
transcript live, and lets you reply mid-run.

## Tabs

Three tabs at the top:

| Tab | Content |
|---|---|
| **Agent** | Live transcript: agent's text + tool calls + screenshots |
| **Test Cases** | Auto-parsed test cases from the transcript, grouped by Module → Flow |
| **Bugs** | Auto-parsed + manually-added bugs, ClickUp-style table |

The **count** next to each tab updates as the run streams (e.g. `Test Cases 12`).

## How a run works (the 4 phases)

When you click **Run**, MobPilot builds a structured prompt with everything
the agent needs and spawns the Claude CLI headless. The agent runs through:

### Phase 0 — Test plan
The agent writes a numbered set of test cases in human-friendly ClickUp
format. Covers happy path + edge cases (validation, navigation, network,
permissions, accessibility, visual parity). Surfaces in the **Test Cases** tab.

### Phase 1 — QA the live app
The agent walks the flow screen by screen using MCP tools:
- `get_screenshot` to see each screen
- `execute_dsl` with `tap` / `swipe` / `type` / `assert_exists` etc.
  to advance through the flow

Every captured screenshot streams into the transcript inline. The agent keeps
a running list of functional issues but doesn't file bugs yet.

### Phase 2 — Visual diff (skipped if Figma toggle is off)
The agent calls `visual_diff` for each screen against its Figma node. Any
`mismatchRatio > 0.05` is flagged as a visual bug.

### Phase 3 — ClickUp bug report
Combines functional + visual issues. Outputs each defect in the exact format
the parser expects:

```
Title: <Module> - <Env>/<Platform> - <one-line title>
Steps to Reproduce:
1. ...
2. ...
Expected Result:
...
Actual Result:
...
Priority: P0|P1|P2|P3
Attachment: <screenshot path>
```

Bugs flow into the **Bugs** tab automatically.

## Live transcript (Agent tab)

Each event renders as a chat-style bubble:

| Event kind | What you see |
|---|---|
| `init` | Session ID pill (small, muted) |
| `text` | Agent's narrative as a chat bubble |
| `tool_use` | Collapsed tool name + JSON args (click to expand) |
| `tool_result` | ✓ ok / ✗ error + inline screenshots (PNG thumbnails — click to enlarge) |
| `result` | Final summary with pass/fail badge |

Auto-scrolls to the latest event unless you've scrolled up. When you scroll
away, a **Jump to latest** button appears.

## Reply input (mid-run interaction)

When the agent is running, a reply input appears at the bottom of the panel:

- Type any free-text + Enter — the message is injected into the live Claude
  session as a follow-up turn
- 4 **quick-action chips** populate the input with common nudges:
  - **Continue clicking** — "keep tapping the primary CTA through the flow"
  - **Tap Next** — primary CTA hint
  - **Try back button** — hardware back probe
  - **Screenshot now** — capture the current screen

Useful when the agent gets stuck on a confirmation dialog or pauses to wait
for input.

## Inline screenshots

Whenever the agent calls `get_screenshot`, the returned PNG renders directly
under the tool result bubble. If multiple screenshots came back, they tile in
a 2-column grid. Click any thumbnail → full-screen lightbox.

## Stop button

Clicking **Stop** does a *hard stop*:
1. Aborts the SSE reader (no more events land)
2. POSTs `DELETE /api/v1/agent/sessions/:id` so the **backend kills the Claude
   subprocess**

Without (2), the Claude process would keep running in the background, racking
up tool calls — exactly the "ghost run" symptom we fixed. The same hard-stop
fires on every other transition: new session, switch session, click Run a
second time, navigate back to Projects, close MobPilot.
