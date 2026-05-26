import { join, resolve } from 'node:path';
import { mkdirSync, readFileSync, existsSync } from 'node:fs';
import { app, BrowserWindow } from 'electron';
import type { FastifyInstance } from 'fastify';
import { DeviceEngine } from '@mobpilot/core-engine';
import { startServer } from '@mobpilot/http-api';
import { registerIpc } from './ipc';

// Pin the app name so `app.getPath('userData')` is `~/.config/MobPilot` in both
// the packaged build (where productName = MobPilot) AND when launched via
// `npx electron out/main/index.js` (where the package.json name would otherwise win).
app.setName('MobPilot');

interface UserConfig { figmaToken?: string }

function loadUserConfig(): UserConfig {
  const path = join(app.getPath('userData'), 'mobpilot.json');
  if (!existsSync(path)) return {};
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as UserConfig;
  } catch {
    return {};
  }
}

let httpServer: FastifyInstance | null = null;

function createWindow(): void {
  const iconPath = app.isPackaged
    ? join(process.resourcesPath, 'icon.png')
    : resolve(__dirname, '../../build/icon.png');
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    title: 'MobPilot',
    icon: iconPath,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      // required: the preload reaches Node built-ins (child_process) via @mobpilot/core-engine
      sandbox: false,
    },
  });

  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'));
  }
  // DevTools is available via Ctrl+Shift+I; we don't auto-open it.
}

void app.whenReady().then(() => {
  // One DeviceEngine instance backs both the IPC layer and the HTTP API.
  const engine = new DeviceEngine();
  registerIpc(engine);
  createWindow();
  // Start the HTTP API in the background so the window appears immediately;
  // a bind failure is logged but must not prevent the UI from opening.
  const projectsRoot = join(app.getPath('userData'), 'projects');
  mkdirSync(projectsRoot, { recursive: true });
  const reportsRoot = join(app.getPath('userData'), 'runs');
  mkdirSync(reportsRoot, { recursive: true });
  const scriptsRoot = join(app.getPath('userData'), 'scripts');
  mkdirSync(scriptsRoot, { recursive: true });
  const webhooksFile = join(app.getPath('userData'), 'webhooks.json');

  // __dirname at runtime is `<repo>/apps/desktop/out/main`, so we walk up FOUR
  // levels (main → out → desktop → apps → mobpilot/) and then into packages/.
  // In packaged builds, electron-builder ships mcp-server/dist as extraResources.
  //
  // We point at `bundle.mjs` (an esbuild-bundled, self-contained ESM file)
  // rather than `index.js` so the spawned MCP subprocess has no dependency on
  // a runnable node_modules — it's a single file with all deps inlined.
  // Spawned via Electron's own binary with ELECTRON_RUN_AS_NODE=1, so users
  // don't need Node.js installed system-wide.
  const defaultMcpPath = app.isPackaged
    ? join(process.resourcesPath, 'mcp-server', 'bundle.mjs')
    : resolve(__dirname, '../../../../packages/mcp-server/dist/bundle.mjs');
  const mcpServerPath = process.env['MOBPILOT_MCP_PATH'] ?? defaultMcpPath;
  console.log('[mobpilot] MCP server path:', mcpServerPath);

  const userConfig = loadUserConfig();
  const figmaToken = process.env['FIGMA_TOKEN'] ?? userConfig.figmaToken;

  // On Windows, `@anthropic-ai/claude-code` installs as `claude.cmd` in
  // %APPDATA%\npm\. Without picking the .cmd extension, spawn would silently
  // fail and Settings would show the agent as "Not configured".
  const defaultClaudeBin = process.platform === 'win32' ? 'claude.cmd' : 'claude';

  // Packaged Electron ships its own Node-capable runtime. Spawning the MCP
  // server via process.execPath + ELECTRON_RUN_AS_NODE=1 means we don't need
  // the user to have Node.js installed system-wide — fixes "MCP not available"
  // when the .deb is launched from the app launcher (no terminal PATH).
  startServer(engine, 8686, {
    projectsRoot,
    reportsRoot,
    scriptsRoot,
    webhooksFile,
    figma: figmaToken ? { token: figmaToken } : undefined,
    agent: {
      claudeBin: process.env['MOBPILOT_CLAUDE_BIN'] ?? defaultClaudeBin,
      mcpServerPath,
      apiBaseUrl: 'http://127.0.0.1:8686',
      mcpRuntimeCommand: process.execPath,
      mcpRuntimeEnv: { ELECTRON_RUN_AS_NODE: '1' },
    },
  })
    .then((srv) => {
      httpServer = srv;
      console.log('MobPilot HTTP API listening on http://127.0.0.1:8686');
    })
    .catch((err: unknown) => {
      console.error('Failed to start MobPilot HTTP API:', err);
    });
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('will-quit', () => {
  void httpServer?.close();
});
