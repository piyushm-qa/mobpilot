import { join, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';
import { app, BrowserWindow } from 'electron';
import type { FastifyInstance } from 'fastify';
import { DeviceEngine } from '@mobpilot/core-engine';
import { startServer } from '@mobpilot/http-api';
import { registerIpc } from './ipc';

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
  // The mobpilot-mcp server must be built (`npm run build`); its path can be
  // overridden via MOBPILOT_MCP_PATH (packaging wires this properly in a later phase).
  const mcpServerPath = process.env['MOBPILOT_MCP_PATH']
    ?? resolve(app.getAppPath(), '../../packages/mcp-server/dist/index.js');
  startServer(engine, 8686, {
    projectsRoot,
    reportsRoot,
    figma: process.env['FIGMA_TOKEN']
      ? { token: process.env['FIGMA_TOKEN'] }
      : undefined,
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
