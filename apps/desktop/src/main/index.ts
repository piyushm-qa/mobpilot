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
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    title: 'MobPilot',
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
  const webhooksFile = join(app.getPath('userData'), 'webhooks.json');

  const defaultMcpPath = app.isPackaged
    ? join(process.resourcesPath, 'mcp-server', 'index.js')
    : resolve(app.getAppPath(), '../../packages/mcp-server/dist/index.js');
  const mcpServerPath = process.env['MOBPILOT_MCP_PATH'] ?? defaultMcpPath;

  const userConfig = loadUserConfig();
  const figmaToken = process.env['FIGMA_TOKEN'] ?? userConfig.figmaToken;

  startServer(engine, 8686, {
    projectsRoot,
    reportsRoot,
    webhooksFile,
    figma: figmaToken ? { token: figmaToken } : undefined,
    agent: {
      claudeBin: process.env['MOBPILOT_CLAUDE_BIN'] ?? 'claude',
      mcpServerPath,
      apiBaseUrl: 'http://127.0.0.1:8686',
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
