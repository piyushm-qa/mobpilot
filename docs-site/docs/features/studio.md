---
sidebar_position: 2
---

# Studio Layout

The Studio is where every QA run happens. It's a 3-column dock + a cockpit
bar at the bottom + a header at the top.

```
┌──────────────────────────────────────────────────────────────────────────┐
│  Header   ‹ MobPilot / Project      Session ▾   ● Device connected   ⋮  │
├────────────────────┬────────────────┬───────────────────────────────────┤
│                    │                │  ┌──────────────────────────────┐ │
│   Figma flow grid  │   Live device  │  │ Agent | Test Cases | Bugs    │ │
│   (2-col tiles)    │   bezel        │  ├──────────────────────────────┤ │
│                    │                │  │                              │ │
│   ↕ scrollable     │   ● LIVE       │  │  Transcript / list           │ │
│                    │                │  │                              │ │
│                    │   ⌂ ← ◫        │  │                              │ │
│                    │                │  │  Reply input + quick chips   │ │
└──────────────────┬─┴────────────────┴──┬───────────────────────────────┘
                   ↕                     ↕
              drag handles to resize columns
┌──────────────────────────────────────────────────────────────────────────┐
│  Cockpit:  [Package ▾]  [Figma key]  [Flow ▾]  [Goal …]  ☐ Auto  [Run]  │
└──────────────────────────────────────────────────────────────────────────┘
```

## Header

| Element | What it does |
|---|---|
| **‹ chevron + brand + project name** | Click to return to Projects screen |
| **Session picker** (history icon) | Switch / create / rename / delete sessions for this project |
| **Status pill** | Green ● = device connected, amber = unauthorized, red = offline |
| **Kebab ⋮** | Access **Metrics** and **Settings** views |

## Figma column (left)

- Hidden until the **Figma** toggle is enabled in the device-column header.
- When a flow is picked, shows every frame as a 2-column phone-bezel grid.
- Scrolls vertically when the flow has more than 4 screens.
- Drag the right edge to resize. Width persists in `localStorage`.

## Device column (center)

The hero of the Studio — a big phone bezel mirroring the connected Android
device in real time (700ms polling).

- **`fps` badge** top-left + **frame age** ("0.5s ago")
- **Figma toggle** top-right — turns the Figma comparison panel on/off
- **Dynamic-island pill** at the top of the screen (visual flair)
- **Glow + brushed-metal chassis** styling for depth
- **`● LIVE`** pill below the phone — pulsing emerald = streaming
- **Nav buttons** below: 🏠 Home / ← Back / ◫ Recent apps — sends real key
  events to the device via `adb`

## Agent column (right)

Tabbed: **Agent** / **Test Cases** / **Bugs**.

- Drag the left edge to resize. Width persists.
- LIVE indicator stays in the tab bar while a run is active.
- See [Agent panel](agent), [Test Cases](test-cases), and [Bugs](bugs) for
  per-tab details.

## Cockpit bar (bottom)

Contains everything you need to start a run:

| Control | Purpose |
|---|---|
| **Package** dropdown | Auto-populated from installed apps on the connected device. Click X to clear. |
| **Figma file key** input | Paste the key from your Figma URL (only needed when the Figma toggle is on) |
| **Flow** dropdown | Sections in the Figma file (e.g. *Onboarding Screens*). Loads after fileKey is set. |
| **Goal** input | Optional free-text — appended to the structured prompt as "extra QA focus" |
| **Auto-launch** toggle | If on, MobPilot starts the bridge + opens the app *before* the agent runs |
| **Run** / **Stop** button | Kicks off / kills the agent |

## Resizable columns

Two vertical drag handles, one on each side of the device column. Drag to
resize the Figma column (240–900px) or the Agent column (260–640px).

- Hover the rail → emerald accent + 3-dot grabber appears
- Document cursor switches to `col-resize` while dragging
- Widths persist per browser in `localStorage`:
  - `mobpilot.studio.figmaWidth`
  - `mobpilot.studio.agentWidth`
