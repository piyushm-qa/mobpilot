---
sidebar_position: 4
---

# Configuration

MobPilot stores configuration in three places:

1. **`~/.config/MobPilot/mobpilot.json`** — global, machine-wide
   (Figma token).
2. **Per-project** in `localStorage` (project schema fields like custom
   prompts, agent behavior, docs).
3. **Environment variables** — for advanced overrides at launch.

---

## Figma token {#figma-token}

Required for the Figma flow picker and the visual-diff comparison.

### Get a token

1. Open Figma → top-right avatar → **Settings**.
2. Scroll to **Personal access tokens** → **Generate new token**.
3. Give it a name (e.g. *MobPilot*). Required scopes:
   - **File content** → *Read*
   - **Library content** → *Read*
4. Copy the token (`figd_...`) — Figma shows it once.

### Save it

Create the config file:

```bash
mkdir -p ~/.config/MobPilot
cat > ~/.config/MobPilot/mobpilot.json << 'EOF'
{
  "figmaToken": "figd_PASTE_YOUR_TOKEN_HERE"
}
EOF
```

Restart MobPilot. Settings → Figma badge should turn green (**Connected**).

### Verify

In Studio, paste a Figma file key into the cockpit. The flow picker should
populate with sections from your file. If you see *"Figma couldn't render
this node"*, the token doesn't have access to that specific file — share the
file with the token's owning account.

---

## Per-project settings

Every project carries its own QA-customization config — open the **Settings**
view (kebab menu → Settings) while inside a project.

### Agent behavior

Free-form instructions prepended to every QA run for this project. Examples:

```
- Always wait 2s after navigation
- Test in English only
- Report any text overflow as P2
- Use account qa@example.com / Pass@123 if a login screen appears
```

### Pre-execution prompt

Runs **before** the QA flow begins. Use for setup steps the agent should
always take first.

```
Before Phase 1: log in with qa@example.com / Pass@123, accept any onboarding
permission dialogs, then dismiss the welcome modal.
```

### Post-execution prompt

Runs **after** the agent finishes Phase 3 (bug report). Use for cleanup or
extra checks.

```
After Phase 3: log out of the app. Add a final summary of any screens that
took >500ms to load.
```

### Custom script

Path to a shell script the agent can invoke via the Bash tool during a run.
Useful for: log scraping, ADB shortcuts, environment setup.

```
/usr/local/bin/my-qa-helpers.sh
```

The agent decides when to call it. The path must be absolute and executable.

### Project docs

Paste the spec, PRD, or notes describing the app under test. The agent
references this to ground its decisions ("does the app's behavior match the
spec?") — turning Claude from a black-box clicker into a spec-aware tester.

---

## Environment variables

Override any of these before launching MobPilot:

| Variable | Purpose | Default |
|---|---|---|
| `FIGMA_TOKEN` | Figma API token (alt to config file) | — |
| `MOBPILOT_CLAUDE_BIN` | Path to claude CLI binary | `claude` (Linux/macOS) · `claude.cmd` (Windows) |
| `MOBPILOT_MCP_PATH` | Path to MobPilot's MCP server entry | Auto-resolved from packaged resources |

Example (Linux):

```bash
FIGMA_TOKEN=figd_xxx MOBPILOT_CLAUDE_BIN=/opt/claude/claude mobpilot-desktop
```

---

## Panel widths (cosmetic)

Drag the vertical handles between the Figma column, device mirror, and Agent
panel. Widths persist in `localStorage` per project under
`mobpilot.studio.figmaWidth` and `mobpilot.studio.agentWidth`.

---

## Sessions

- Stored in `localStorage` under `mobpilot.sessions.{projectId}` as a list.
- Each session keeps the full event transcript so you can replay any past run.
- Auto-trimmed when localStorage quota is hit (oldest events first).
- To clear all sessions for a project, delete each one from the session
  picker dropdown (✗ icon on hover).

---

## Auto-launch toggle

A small **Auto-launch** checkbox sits next to the **Run** button.

- **Off** (default) — clicking Run hands the goal to the agent and the
  *agent itself* calls `start_bridge` + `open_app` as its first MCP actions.
- **On** — MobPilot pre-launches the app on the device *before* the agent
  starts. Useful when you want to verify the device is on the right screen
  before the agent takes over.
