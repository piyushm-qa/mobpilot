---
sidebar_position: 5
---

# Troubleshooting

## Install errors

### `Could not get lock /var/lib/dpkg/lock-frontend`

Another apt process crashed and left stale lock files. Fix:

```bash
sudo rm /var/lib/dpkg/lock-frontend /var/lib/dpkg/lock /var/cache/apt/archives/lock
sudo dpkg --configure -a
sudo dpkg -i mobpilot-desktop_0.1.0_amd64.deb
sudo apt -f install
```

### Windows SmartScreen blocks the `.exe`

The installer isn't code-signed (we don't have a publisher cert yet). Click
**More info** → **Run anyway**.

---

## "AI Agent: Not configured"

The Settings → AI Agent badge is red.

1. Check Claude CLI is installed: `which claude` (Linux) or `where claude.cmd`
   (Windows).
2. If missing: `npm install -g @anthropic-ai/claude-code`.
3. Restart MobPilot.
4. If still red, set the exact path:
   ```bash
   export MOBPILOT_CLAUDE_BIN=$(which claude)
   mobpilot-desktop
   ```

---

## "Figma: Not configured" / `Figma couldn't render this node`

1. Confirm `~/.config/MobPilot/mobpilot.json` exists and has a valid
   `figmaToken` field.
2. Restart MobPilot after any token change.
3. If the token is correct but a specific frame still fails, the token's owner
   doesn't have access to that Figma file — share the file or use a different
   token.

---

## "MCP server not connected" hallucination

If the agent claims `mcp__mobpilot__*` tools aren't available even though
Settings → AI Agent is green:

- Confirm the agent run was launched via Run button inside MobPilot (not by
  copy-pasting the prompt into a standalone Claude session).
- The MobPilot orchestrator spawns Claude with `--strict-mcp-config` so the
  agent should only see the mobpilot MCP. If it ever hallucinates again, file
  the issue — it likely means an upstream regression in Claude CLI.

---

## Device shows `unauthorized`

When you run `adb devices`, your phone is listed as `unauthorized`.

1. On the phone, when the *Allow USB debugging?* dialog appears, tap
   **Always allow** + **OK**.
2. If the dialog never appeared:
   - Toggle USB debugging off then on (Developer options).
   - Replug USB.
   - Run `adb kill-server && adb start-server`.

---

## Live preview is frozen / shows "Waiting for screenshot…"

1. Verify `adb devices` shows your device as `device`, not `offline`.
2. In Studio, click the device row in the device dropdown to reconnect.
3. Click **Bridge** in the device card to (re)start the automation bridge.

---

## Run produces 400: `invalid .mob script`

The agent sent a malformed DSL. Common causes:

- **`script` passed as JSON string** — handled gracefully now (the MCP server
  auto-parses string-shaped scripts).
- **Invalid action name** — only these are valid:
  `open_app, kill_app, tap, swipe, type, press_key, wait_for, delay,
  assert_exists, assert_count, assert_text`.
  There is **no `observe` action** — use `get_screenshot` MCP tool to inspect
  the live screen.

---

## Run produces `image dimensions differ`

Past behavior — fixed in current build. The pixel-diff now auto-resizes the
Figma reference to match the device screenshot dimensions before comparing.

---

## Two sessions / ghost runs

If a run keeps consuming Claude tokens after you thought it was stopped:

- Click **New session** in the session picker — this kills the backend agent
  before clearing the view.
- Or close MobPilot — the server's `onClose` hook murders every live session.

---

## Where to look for logs

| Layer | Path |
|---|---|
| Main process stdout | `/tmp/mp.log` if launched from the run script; otherwise visible in the terminal |
| Renderer console | DevTools (Ctrl+Shift+I inside MobPilot) |
| MCP server | Spawned per-run; output captured in the agent transcript's tool_result frames |
| Claude CLI | `~/.claude/...` logs |

---

## Still stuck?

Open the DevTools console (`Ctrl+Shift+I`) and copy any red errors. File an
issue at [github.com/wmt-tushar/mobpilot/issues](https://github.com/wmt-tushar/mobpilot/issues)
with: OS, version (`mobpilot-desktop --version`), the error text, and the
last 30 lines of `/tmp/mp.log`.
