import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, Menu, safeStorage, shell } from 'electron';
import { startServer, type MobPilotServer, type SecretCodec } from '@mobpilot/http-api';
import { findClaudeBin } from '@mobpilot/doctor';

app.setName('MobPilot');
// Separate profile (e2e tests, side-by-side installs). Must run before 'ready'.
if (process.env['MOBPILOT_USER_DATA']) app.setPath('userData', resolve(process.env['MOBPILOT_USER_DATA']));

const isDev = !app.isPackaged;
const token = randomBytes(24).toString('hex');
let server: (MobPilotServer & { url: string }) | null = null;
let serverError: string | null = null;
let win: BrowserWindow | null = null;

/** Resources live next to app.asar when packaged, in the repo in dev. */
const resources = (...p: string[]): string =>
  isDev ? resolve(__dirname, '../..', ...p) : join(process.resourcesPath, ...p);

const runtimeDir = process.env['MOBPILOT_RUNTIME_DIR'] ?? resources('runtime');
const mcpServerPath = process.env['MOBPILOT_MCP_PATH']
  ?? (isDev ? resolve(__dirname, '../../../../packages/mcp-server/dist/bundle.mjs') : join(process.resourcesPath, 'mcp-server', 'bundle.mjs'));
const iconPath = isDev ? resolve(__dirname, '../../build/icon.png') : join(process.resourcesPath, 'icon.png');

/** Electron's own binary doubles as Node for the MCP server, Appium and test runners. */
const nodeEnv = { ELECTRON_RUN_AS_NODE: '1' };

/**
 * OS-keychain encryption for integration tokens. safeStorage only reports
 * availability after 'ready' on Linux/Windows, so this must be built in boot().
 */
function secretCodec(): SecretCodec {
  if (!safeStorage.isEncryptionAvailable()) {
    console.warn('[mobpilot] OS encryption unavailable — integration tokens are stored unencrypted');
    return { encrypt: (s) => s, decrypt: (s) => s };
  }
  return {
    encrypt: (s) => `enc:${safeStorage.encryptString(s).toString('base64')}`,
    decrypt: (s) => (s.startsWith('enc:') ? safeStorage.decryptString(Buffer.from(s.slice(4), 'base64')) : s),
  };
}

async function boot(): Promise<void> {
  const common = {
    workspaceRoot: join(app.getPath('userData'), 'workspace'),
    token,
    version: app.getVersion(),
    secretCodec: secretCodec(),
    runtime: { runtimeDir, nodeBin: process.execPath, nodeEnv },
    agent: {
      mcpServerPath,
      mcpRuntimeCommand: process.execPath,
      mcpRuntimeEnv: nodeEnv,
      // Desktop launches often lack ~/.local/bin or %APPDATA%\npm on PATH: look where installers put it.
      defaultClaudeBin: process.env['MOBPILOT_CLAUDE_BIN'] ?? findClaudeBin() ?? (process.platform === 'win32' ? 'claude.cmd' : 'claude'),
    },
  };
  try {
    server = await startServer({ ...common, port: 8686 });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw e;
    // Another MobPilot (or anything else) owns 8686 — take any free port.
    server = await startServer({ ...common, port: 0 });
  }
  console.log(`[mobpilot] API ${server.url} · runtime ${runtimeDir} · mcp ${mcpServerPath}`);
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    title: 'MobPilot',
    icon: existsSync(iconPath) ? iconPath : undefined,
    backgroundColor: '#0b0c10',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  win.once('ready-to-show', () => win?.show());
  // External links open in the user's browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url) && !url.startsWith(server?.url ?? '\0')) void shell.openExternal(url);
    else if (server && url.startsWith(server.url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devUrl) void win.loadURL(devUrl);
  else void win.loadFile(join(__dirname, '../renderer/index.html'));
}

// ─── IPC: only desktop-integration helpers; all data goes through the API ───
ipcMain.on('mobpilot:config', (e) => {
  e.returnValue = {
    apiBase: server?.url ?? '',
    token,
    serverError,
    version: app.getVersion(),
    platform: process.platform,
  };
});
ipcMain.handle('mobpilot:choose-dir', async (_e, title: string) => {
  const r = await dialog.showOpenDialog(win!, { title, properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? null : r.filePaths[0] ?? null;
});
ipcMain.handle('mobpilot:choose-file', async (_e, title: string, extensions: string[]) => {
  const r = await dialog.showOpenDialog(win!, { title, properties: ['openFile'], filters: extensions.length ? [{ name: 'Files', extensions }] : [] });
  return r.canceled ? null : r.filePaths[0] ?? null;
});
ipcMain.handle('mobpilot:show-item', (_e, p: string) => { shell.showItemInFolder(p); });
ipcMain.handle('mobpilot:open-path', (_e, p: string) => shell.openPath(p));
ipcMain.handle('mobpilot:open-external', (_e, url: string) => {
  if (/^https?:\/\//.test(url)) return shell.openExternal(url);
  return undefined;
});
ipcMain.handle('mobpilot:open-trace', (_e, tracePath: string) => {
  const cli = join(runtimeDir, 'node_modules', '@playwright', 'test', 'cli.js');
  const child = spawn(process.execPath, [cli, 'show-trace', tracePath], { env: { ...process.env, ...nodeEnv }, detached: true, stdio: 'ignore' });
  child.on('error', () => {});
  child.unref();
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });

  void app.whenReady().then(async () => {
    Menu.setApplicationMenu(isDev ? Menu.getApplicationMenu() : null);
    try {
      await boot();
    } catch (e) {
      serverError = (e as Error).message;
      console.error('[mobpilot] failed to start API', e);
    }
    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  let closing = false;
  app.on('before-quit', (e) => {
    if (closing || !server) return;
    closing = true;
    e.preventDefault();
    void server.app.close().finally(() => app.quit());
  });
}
