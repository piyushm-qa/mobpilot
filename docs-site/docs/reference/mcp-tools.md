---
sidebar_position: 3
---

# MCP Tools Reference

MobPilot ships an MCP (Model Context Protocol) server with 14 tools the agent
uses to drive the device and capture state. All tool names are
`mcp__mobpilot__{toolName}`.

## Discovery

The server is auto-connected when MobPilot launches a Claude run. To see the
raw tool list outside the app:

```bash
echo '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' | \
  env ELECTRON_RUN_AS_NODE=1 /opt/MobPilot/mobpilot-desktop \
  /opt/MobPilot/resources/mcp-server/bundle.mjs
```

## Device discovery

### `list_devices`
List all connected Android devices + emulators.
- **Args:** none
- **Returns:** `[{ id, name, platform, state, isEmulator }]`

### `get_device`
Get details for one device by serial.
- **Args:** `{ deviceId: string }`
- **Returns:** Device object as above

### `list_emulators`
List installed AVDs (not running, just available).
- **Args:** none
- **Returns:** `[{ name, target, ... }]`

### `start_emulator`
Launch an AVD by name.
- **Args:** `{ name: string }`

## Automation bridge

### `start_bridge`
Start the uiautomator2 bridge on a device. **Required before any DSL action.**
- **Args:** `{ deviceId: string }`

### `stop_bridge`
Stop the bridge.
- **Args:** `{ deviceId: string }`

## Screen capture

### `get_screenshot`
Capture a PNG of the current screen.
- **Args:** `{ deviceId: string }`
- **Returns:** PNG image content (renders inline in the Agent transcript)

## App management

### `list_apps`
List installed application package names.
- **Args:** `{ deviceId: string }`
- **Returns:** `[{ packageName }]`

### `install_app`
Install an APK from a local file path.
- **Args:** `{ deviceId: string, apkPath: string }`

### `uninstall_app`
Uninstall by package name.
- **Args:** `{ deviceId: string, packageName: string }`

## DSL execution

### `execute_dsl` ⭐
The workhorse — drive the UI with a `.mob` script.
- **Args:** `{ deviceId: string, script: <DSL object> }`
- **Returns:** Per-step trace, pass/fail
- **Important:** `script` MUST be a JSON object, not a string

See [DSL Reference](dsl) for the full script schema.

## Test projects (legacy)

### `test_list_projects`
List on-disk .mob test projects (the file-based projects, NOT the localStorage
projects MobPilot's UI uses).
- **Args:** none

### `test_run`
Run a stored .mob test by name.
- **Args:** `{ deviceId: string, projectId: string, testName: string }`

## Visual comparison

### `visual_diff` ⭐
Compare the current device screen against a Figma frame.
- **Args:** `{ deviceId: string, fileKey: string, nodeId: string }`
- **Returns:**
  ```json
  {
    "width": 1080,
    "height": 2392,
    "mismatchPixels": 1842,
    "mismatchRatio": 0.0007,
    "diffImageBase64": "iVBORw0..."
  }
  ```
- **Threshold:** `mismatchRatio > 0.05` counts as a visual bug
- **Auto-resize:** the Figma image is automatically rescaled to match the
  device screenshot's dimensions before comparing (nearest-neighbor). So
  Figma at 390×844 vs device at 1080×2392 just works.

## Tool naming pitfalls

- Always `mcp__mobpilot__*` — never `mcp__mobai__*` (common LLM hallucination)
- Tool calls happen via Claude's MCP system — `mcp__mobpilot__execute_dsl`
  is one call, not two separate calls
- If you ever see "No such tool available", check that MobPilot is using the
  bundled MCP path (`/opt/MobPilot/resources/mcp-server/bundle.mjs`) not the
  unbundled `index.js`
