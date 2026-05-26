---
sidebar_position: 2
---

# Installation

MobPilot ships as one installer per platform. Pick yours and follow the
3-minute setup.

## System requirements

| Resource | Minimum |
|---|---|
| OS | Windows 10/11 x64 · Ubuntu 22.04+ / any modern apt-based Linux x64 |
| RAM | 4 GB free |
| Disk | 500 MB |
| Node.js | Required for Claude CLI install (v18+) |
| Android SDK platform-tools | For `adb` device control |

---

## Linux — `.deb` (Debian / Ubuntu)

```bash
# Install
sudo apt install ./mobpilot-desktop_0.1.0_amd64.deb

# Launch
mobpilot-desktop
# or from your application menu under "Development"
```

The bundled MCP server lives at `/opt/MobPilot/resources/mcp-server/` — no
manual configuration needed.

### Linux dependencies (auto-installed by apt)

The `.deb` declares these — apt resolves them automatically:
`libgtk-3-0, libnotify4, libnss3, libxss1, libxtst6, xdg-utils, libatspi2.0-0, libuuid1, libsecret-1-0`.

You'll also need `adb` for device control:

```bash
sudo apt install android-tools-adb
```

---

## Windows — `.exe`

Two flavors, pick one:

### Setup installer (recommended)
`MobPilot-0.1.0-Setup-x64.exe` — wizard installs to `%LOCALAPPDATA%\Programs\MobPilot`,
adds Start menu + desktop shortcuts, registers an uninstaller. **Per-user
install, no admin / UAC prompt.**

1. Double-click the `.exe`.
2. Pick install directory (default works).
3. Finish.

### Portable
`MobPilot-0.1.0-Portable-x64.exe` — single file, no installer. Double-click to
run from anywhere (USB drive, Downloads, wherever). Useful when you can't
install software on a corporate machine.

### Windows prerequisites

1. **adb** — install Android SDK platform-tools and add to PATH.
   Easy path: install [Scrcpy](https://github.com/Genymobile/scrcpy/releases)
   which bundles adb; or [download platform-tools](https://developer.android.com/tools/releases/platform-tools)
   directly and unzip.

2. **Node.js + Claude CLI** — see the next section.

---

## Install Claude CLI (both platforms)

MobPilot drives the QA agent through the Anthropic Claude CLI. Install once
with npm:

```bash
npm install -g @anthropic-ai/claude-code
```

Then log in once (opens a browser):

```bash
claude login
```

MobPilot will detect the installed CLI on its next launch (Settings → AI Agent
badge should read **Connected**).

> **Auto-detect on Windows:** MobPilot looks for `claude.cmd` on Windows and
> `claude` on Linux/macOS automatically. If your install path is unusual, set
> the env var `MOBPILOT_CLAUDE_BIN=/full/path/to/claude` before launching.

---

## Verify the install

1. Launch MobPilot.
2. Open **Settings** (kebab menu top-right → Settings).
3. Both badges should be green:
   - **Claude Agent**: Connected
   - **Figma**: Connected (only if you've already set a token — see
     [Configuration](configuration))
4. Connect an Android device via USB with **USB debugging enabled**. Run
   `adb devices` from a terminal — it must list your device as `device` (not
   `unauthorized` or `offline`).
5. In MobPilot's project picker, create a new project, then in the cockpit
   pick your device from the package dropdown.

If anything's red, jump to [Troubleshooting](troubleshooting).
