# MobPilot — Setup & Run Instructions

## Prerequisites

| Tool | Purpose | Install |
|------|---------|---------|
| **Node.js 20+** | Runtime | https://nodejs.org |
| **Claude CLI** (`claude`) | AI agent | https://claude.ai/code — run `claude login` after install |
| **ADB** | Android device bridge | Android SDK Platform Tools or `winget install Google.PlatformTools` |
| **Git** | Source control | https://git-scm.com |

Optional:
- **scrcpy** — device screen mirroring (`winget install Genymobile.scrcpy` / `apt install scrcpy`)
- **Maestro** — `.yaml` script runner (`curl -Ls "https://get.maestro.mobile.dev" | bash`)

---

## First-time setup

```bash
git clone https://github.com/wmt-tushar/mobpilot
cd mobpilot
npm install
npm -w @mobpilot/mcp-server run build   # required once; rebuilds when mcp-server changes
```

Verify `claude` is in your PATH:
```bash
claude --version    # should print a version number
```

---

## Running in development

### Windows (PowerShell)

`ELECTRON_RUN_AS_NODE` must NOT be `1` when launching, otherwise Electron starts in
Node.js mode and immediately crashes with `TypeError: Cannot read properties of
undefined (reading 'setName')`.

```powershell
# Clear the variable for this launch only, then start:
$env:ELECTRON_RUN_AS_NODE = $null
npm run dev
```

Or open a **fresh terminal** (no inherited env vars) and run `npm run dev`.

### Linux / macOS

```bash
npm run dev
```

The Electron window opens and the embedded HTTP API starts automatically on
**http://127.0.0.1:8686**.

---

## How the server works

The HTTP API server runs **inside the Electron main process** — it is NOT a
separate process you need to start. It starts when you open the app and stops
when you close the window.

- **Dev**: server starts ~2 s after the window opens (async startup)
- **Packaged exe / deb / AppImage**: server starts the same way — just launch
  the app from the installer or file manager, no terminal needed

The renderer (UI) talks to `http://127.0.0.1:8686` via the internal API.

---

## Running the agent

Two modes are available in the bottom bar:

| Button | Behavior |
|--------|----------|
| **Run** | Spawns `claude` as a background process; streams output to the UI transcript |
| **Terminal** | Opens a visible `cmd.exe` / terminal window running `claude` — use this if Run fails or you want to see raw output |

Both modes use the same MCP config and goal text.

---

## Building packages

```bash
# Windows — NSIS installer + portable EXE
npm -w @mobpilot/mcp-server run build
npm run package
# → dist/MobPilot-*-Setup-x64.exe
# → dist/MobPilot-*-Portable-x64.exe

# Linux — .deb + AppImage
npm -w @mobpilot/mcp-server run build
npm run package
# → dist/MobPilot-*.deb
# → dist/MobPilot-*.AppImage
```

Install on Linux:
```bash
sudo dpkg -i dist/MobPilot-*.deb
mobpilot                 # or launch from the app menu
```

The packaged app is self-contained: the MCP server bundle is embedded as an
extra resource and Electron's own runtime is used to run it — no system
Node.js required.

---

## Environment variables

| Variable | Default | Description |
|----------|---------|-------------|
| `MOBPILOT_CLAUDE_BIN` | `claude` | Override the claude binary path |
| `MOBPILOT_MCP_PATH` | auto-detected | Override the MCP server bundle path |
| `FIGMA_TOKEN` | — | Figma personal access token (alternative to `mobpilot.json`) |
| `ELECTRON_RUN_AS_NODE` | — | **Do not set to `1`** — forces Node.js mode, breaks the app |

---

## Figma integration

1. Create a personal access token at https://www.figma.com/developers/api#access-tokens
2. Save it to `~/.config/MobPilot/mobpilot.json` (Linux/Mac) or
   `%APPDATA%\MobPilot\mobpilot.json` (Windows):
   ```json
   { "figmaToken": "figd_YOUR_TOKEN_HERE" }
   ```
3. Restart MobPilot — Settings → Figma should show **Connected**

---

## Troubleshooting

### "Could not reach the API server"

The renderer cannot talk to the HTTP API. Check in order:

1. **Is the server running?**
   ```powershell
   (Get-NetTCPConnection -LocalPort 8686 -State Listen -ErrorAction SilentlyContinue).OwningProcess
   # empty = server is NOT running; a PID = server is up
   ```
2. **Port conflict** — a previous Electron window is still holding port 8686:
   ```powershell
   $pid = (Get-NetTCPConnection -LocalPort 8686 -State Listen -EA SilentlyContinue).OwningProcess
   if ($pid) { Stop-Process -Id $pid -Force }
   # wait 3–5 s for TIME_WAIT to clear, then restart
   npm run dev
   ```
3. **`ELECTRON_RUN_AS_NODE=1`** — the app started in Node.js mode and the window
   opened but the server never started. See the Windows launch steps above.

### "spawn EINVAL" (500 error on agent run)

Fixed in current code: Windows now uses `shell: true` for spawning `claude`, which
lets cmd.exe resolve `.exe` and `.cmd` files equally.

### Agent status shows "Not configured"

`claude` is not in PATH. Install the Claude CLI and run `claude login`, then verify:
```bash
claude --version
```

### MCP server missing / "bundle.mjs not found"

Run the build step:
```bash
npm -w @mobpilot/mcp-server run build
```

### App crashes at startup on Windows — `TypeError: Cannot read ... 'setName'`

`ELECTRON_RUN_AS_NODE=1` is set in your shell session. Unset it:
```powershell
$env:ELECTRON_RUN_AS_NODE = $null
npm run dev
```
