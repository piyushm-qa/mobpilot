---
sidebar_position: 2
---

# Maestro YAML Reference

Mobile projects in MobPilot now drive the device via **Maestro**. Claude
writes a Maestro YAML flow, MobPilot saves it under `~/.config/MobPilot/scripts/`,
and `maestro test <flow.yaml>` actually runs against the connected Android (or iOS) device.

Full Maestro docs live at [maestro.mobile.dev](https://maestro.mobile.dev) — this
page covers the conventions MobPilot's agent prompts produce so you know what
to expect in the Script tab.

## Skeleton

```yaml
appId: com.example.app
---
- launchApp
- assertVisible: "Welcome"
- tapOn: "Get Started"
- inputText: "qa@example.com"
- tapOn: "Submit"
- waitForAnimationToEnd
- assertVisible: "Dashboard"
```

The `---` separator divides the **config header** from the **steps**. Only
`appId:` is required in the header.

## Step types you'll see most

| Step | What it does |
|---|---|
| `launchApp` | Cold-launches the app declared in `appId` |
| `tapOn: "Text"` | Taps an element matching the visible text |
| `tapOn: { id: "elementId" }` | Taps by resource id |
| `inputText: "..."` | Types into the focused field |
| `pressKey: BACK` | Hardware key event (BACK, HOME, ENTER) |
| `swipe: { direction: UP }` | Swipe gesture |
| `assertVisible: "Text"` | Fails the flow if the text isn't on screen |
| `assertNotVisible: "Text"` | Inverse assertion |
| `waitForAnimationToEnd` | Pause until animations settle |
| `extendedWaitUntil` | Wait with custom condition + timeout |
| `repeat` | Run a sub-list of steps N times |

## Why MobPilot generates this format

- **Real automation framework.** Maestro is the standard for mobile QA in 2025+.
- **Cross-platform.** The same YAML drives Android and iOS — no rewriting per OS.
- **Readable.** Non-engineers can read the YAML and understand the flow.
- **Reusable.** You can copy a Maestro YAML out of MobPilot's Script tab and run
  it standalone with `maestro test flow.yaml` for CI.

## What MobPilot does extra

- **Live edit** — Open the Script tab while a run is going. Pause the agent
  (`Stop`), edit the YAML, click **Run** in the tab — only your edited version
  executes.
- **Per-session storage** — Every QA session has its own flow file. Switch
  sessions and the Script tab swaps to that session's flow.
- **Streamed updates** — When the agent calls `write_script`, the Monaco
  editor updates in real time so you can watch the YAML get built.

## Install Maestro

If the Script tab errors with *"maestro command not found"*:

```bash
curl -Ls "https://get.maestro.mobile.dev" | bash
```

Restart MobPilot. Or set `MOBPILOT_MAESTRO_BIN=/path/to/maestro` if it's
installed somewhere PATH can't find.
