---
sidebar_position: 3
---

# Figma Integration

MobPilot pulls flows directly from Figma and uses them to drive the agent
(test plan generation) AND to verify visual parity (visual diff).

## Setup

1. Get a Figma personal access token — see
   [Configuration → Figma token](../configuration#figma-token).
2. Save it once to `~/.config/MobPilot/mobpilot.json`:
   ```json
   { "figmaToken": "figd_..." }
   ```
3. Restart MobPilot. Settings → Figma → should show **Connected**.

## File key

The long ID in a Figma URL:

```
https://www.figma.com/design/EXSlq8NhM3p3QDEpSZAieI/My-Design?node-id=…
                           ^^^^^^^^^^^^^^^^^^^^^^
                           this part is the fileKey
```

Paste it into the **Figma file key** input in the Studio cockpit. The flow
picker next to it loads automatically.

## Flows = Figma sections

A **flow** in MobPilot is a Figma **SECTION** (the gray pill labels). MobPilot
walks every frame inside the section in document order. So if your Figma file
has:

```
Page: "Capture Ski"
  └── Section "Onboarding Screens"
       ├── Frame "OB1"
       ├── Frame "OB2"
       └── Frame "OB3"
```

The flow picker will list **Onboarding Screens (3 screens)**. Pick it and:

- The Figma column renders OB1, OB2, OB3 in order
- The agent's prompt receives the screen list:
  ```
  1. OB1 (nodeId=550:120)
  2. OB2 (nodeId=550:121)
  3. OB3 (nodeId=550:122)
  ```
- Phase 2 (visual diff) compares each captured device screen against the
  corresponding Figma node.

## Frames without sections

If the page has loose frames not inside a section, MobPilot creates a
**synthetic flow** named after the page itself so no frames are dropped.

## Toggling Figma on/off

Click the **Figma** button in the device column header.

- **Off** — Figma column hidden, agent prompt skips Phase 2 (visual diff)
  entirely
- **On** — Figma column shown, agent compares each captured screen against
  the Figma node, mismatch > 5% = visual bug

## Confirmation modal before runs

When you click Run with Figma + a flow selected, a confirmation modal
appears showing every frame in the flow side-by-side. "Right flow — start QA"
or "Wrong flow — cancel". Prevents accidentally running against the wrong
section.

## Visual diff details

The pixel-diff lives in `@mobpilot/figma-diff`:

- Captures device screenshot
- Pulls the Figma frame as PNG at scale 1
- **Auto-resizes** the smaller of the two to match the other's dimensions
  (nearest-neighbor, ~O(w·h))
- Runs `pixelmatch` with threshold 0.1
- Returns `{ width, height, mismatchPixels, mismatchRatio, diffPng }`
- `mismatchRatio > 0.05` (5%) is a visual bug

The diff PNG is sent back to the agent which references it in the bug's
`Attachment:` field.

## API endpoints

| Endpoint | Returns |
|---|---|
| `GET /api/v1/figma/status` | `{ configured: boolean }` |
| `GET /api/v1/figma/files/:key/flows` | `{ flows: [{ id, name, page, frames: [...] }] }` |
| `GET /api/v1/figma/files/:key/frames` | All top-level frames (no section grouping) |
| `GET /api/v1/figma/files/:key/nodes/:nodeId/image` | The frame as PNG bytes |
| `POST /api/v1/visual-diff` | Run a visual diff for one device + one Figma node |

You can hit these directly from another tool if you want to embed MobPilot's
Figma engine in your own pipeline.
