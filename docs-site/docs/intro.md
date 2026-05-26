---
sidebar_position: 1
slug: /
---

<img src="/img/logo.svg" alt="MobPilot" width="120" style={{display:'block', marginBottom: '1rem', color: '#10b981'}} />

# MobPilot

**AI-driven mobile + web QA studio.** Drive Android devices via **Maestro** OR
web browsers via **Playwright** through end-to-end test flows using Claude as
your automation agent. Pair a device or pick a URL, hand it a Figma flow, and
let MobPilot walk the app while collecting screenshots, test cases, and
ClickUp-formatted bug reports.

## 📥 Download

Grab the latest installer for your OS from the shared Drive folder:

➡️ **[Download MobPilot (.deb / .exe)](https://drive.google.com/drive/folders/1Wj18gLbql0MSCwhT-J_VsP94fRkXQngt?usp=sharing)**

| Platform | File | Size |
|---|---|---|
| 🐧 Linux  | `mobpilot-desktop_0.1.0_amd64.deb` | 75 MB |
| 🪟 Windows installer | `MobPilot-0.1.0-Setup-x64.exe` | 81 MB |
| 🪟 Windows portable | `MobPilot-0.1.0-Portable-x64.exe` | 81 MB |

See [Installation](installation) for the per-platform setup steps.

## What MobPilot does

- **Live device mirror** — see the connected Android screen in a phone bezel
  inside the app, updated in real time.
- **Figma flow preview** — paste a Figma file key and pick a section (e.g.
  *Onboarding Screens*); MobPilot grids every frame next to the device.
- **Agent QA runs** — Claude walks the flow screen by screen using a built-in
  DSL (`tap`, `swipe`, `type`, `assert_exists`, …) and captures screenshots.
- **Visual diff vs Figma** — every captured screen is auto-compared against
  the matching Figma frame; mismatches are flagged as visual bugs.
- **ClickUp-style boards** — auto-parses test cases and bugs from the run
  transcript; manually add bugs too. Copy-paste ready for ClickUp.
- **Sessions per project** — every run is saved. Switch between flows in one
  project, rename sessions, replay the transcript any time.

## Who this is for

QA engineers and devs at small-to-mid product teams who want **end-to-end
mobile testing without writing test scripts**. You describe the flow, MobPilot
+ Claude do the clicking.

## Next steps

- [Install MobPilot](installation) on Windows or Linux
- [Quick Start](quick-start) — first project + first run in 10 minutes
- [Configuration](configuration) — Figma token, custom prompts, per-project setup
- [Troubleshooting](troubleshooting) — common errors and fixes

## Feature deep-dives

- **[Projects](features/projects)** — top-level container, schema, storage
- **[Studio Layout](features/studio)** — header, columns, cockpit, resizable panels
- **[Figma Integration](features/figma)** — file keys, flows, sections, visual diff
- **[Agent Panel](features/agent)** — tabs, 4-phase runs, mid-run replies, screenshots
- **[Test Cases](features/test-cases)** — Module/Flow hierarchy, status pills, copy out
- **[Bugs](features/bugs)** — ClickUp format, manual add, attachment preview
- **[Sessions](features/sessions)** — multi-session per project, auto-rename, replay
- **[Settings](features/settings)** — per-project customization

## Reference

- **[Architecture](reference/architecture)** — how the 4 layers fit together
- **[DSL Reference](reference/dsl)** — every action the agent can call
- **[MCP Tools](reference/mcp-tools)** — all 14 tools the agent has access to
- **[HTTP API](reference/http-api)** — REST endpoints, SSE streams, webhooks
