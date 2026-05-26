---
sidebar_position: 8
---

# Settings

Per-project customization for the agent. Open via the **kebab menu (⋮)** in
the top-right of the Studio header → **Settings**.

The settings page has two sections:

1. **Integrations** — read-only status badges for Claude Agent + Figma
2. **Per-project customization** — write-side knobs that flow into the agent
   prompt on every run

## Integrations row

### Claude Agent

| Status | Meaning |
|---|---|
| 🟢 Connected | Claude CLI is reachable and the mobpilot MCP server is loaded |
| 🟡 Not configured | `MOBPILOT_CLAUDE_BIN` env var missing or `claude` not on PATH |
| 🔴 API unreachable | The MobPilot HTTP API on `:8686` isn't responding (rare) |

Backed by `GET /api/v1/agent/status`.

### Figma

| Status | Meaning |
|---|---|
| 🟢 Connected | `figmaToken` is set and saved in `~/.config/MobPilot/mobpilot.json` |
| 🟡 Not configured | Token missing or empty |
| 🔴 API unreachable | Server unreachable |

Backed by `GET /api/v1/figma/status`.

If either is yellow/red, the hint text below the badge tells you exactly
what to do.

## Per-project customization

All four fields persist to the project record in `localStorage` (`mobpilot.projects.v1`).
They auto-save as you type. Every agent run for this project will see them.

### Agent behavior

Extra instructions prepended to **every** run's goal. Use for project-wide
QA conventions:

```
- Always wait 2s after each navigation
- Test in English only
- Report any text overflow as P2
- The login email is qa@example.com / Pass@123 if a login screen appears
- This app has 2-factor auth — the test OTP is always 123456
```

The agent receives this as a top-level instruction block:

```
═══ AGENT BEHAVIOR (project-specific) ═══
- Always wait 2s after each navigation
- Test in English only
- ...
```

### Pre-execution prompt

Runs **before** Phase 1. Use for setup steps:

```
Before Phase 1: log in with qa@example.com / Pass@123, dismiss any onboarding
permission dialogs, then dismiss the "What's New" modal.
```

Surfaces as:

```
═══ PRE-EXECUTION (run these instructions BEFORE Phase 1) ═══
Before Phase 1: log in with ...
```

### Post-execution prompt

Runs **after** Phase 3. Use for cleanup or extra reports:

```
After Phase 3: log out of the app, add a final summary listing any screens
that took longer than 500ms to load, and confirm cache was cleared.
```

### Custom script

Absolute path to a shell script the agent can invoke via the Bash tool.
Useful for: log scraping, ADB shortcuts, environment setup, custom
assertions that don't fit the DSL.

```
/usr/local/bin/my-qa-helpers.sh
```

The agent is told the path is available and decides when to call it. Must
be executable (`chmod +x`).

### Project docs

Paste the spec, PRD, design doc, or release notes describing what the app
should do. The agent grounds its testing in this text:

```
The app implements a magic-link login. Users tap "Send Magic Link", receive
an email with a one-time link, tap it → arrive on the Home screen logged in.
Sessions last 7 days. No password is ever entered in this app.

Onboarding has 3 screens: Welcome, Features, Permissions.
The Skip button on Welcome should land on Home (not Permissions).
```

Surfaces in the agent prompt as a `═══ PROJECT DOCS / SPEC ═══` block. The
agent quotes from it when reporting divergences between spec and reality —
turning Claude from a black-box clicker into a spec-aware tester.

## Environment variable overrides

| Var | Default | What it does |
|---|---|---|
| `FIGMA_TOKEN` | (none) | Alt source for the Figma token if you don't want to use the config file |
| `MOBPILOT_CLAUDE_BIN` | `claude` (Linux/macOS) · `claude.cmd` (Windows) | Override the Claude CLI binary path |
| `MOBPILOT_MCP_PATH` | Auto-resolved from packaged resources | Override the MCP server entry point |

Example:

```bash
FIGMA_TOKEN=figd_xxx MOBPILOT_CLAUDE_BIN=/opt/claude/claude mobpilot-desktop
```
