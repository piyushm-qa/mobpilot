import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, nativeTheme, safeStorage, shell } from 'electron';
import { startServer, type MobPilotServer, type SecretCodec } from '@mobpilot/http-api';
import { findClaudeBin, findCodexBin } from '@mobpilot/doctor';
import { PathGrants, allowPermission, canNavigate, canOpenExternal, canOpenPath, canOpenTrace, canShowItem } from './policy';
import { electronPdfRenderer } from './pdf';
import { electronAnnotator } from './annotate';
import { writeFile } from 'node:fs/promises';

/** `--export-bug-report=<projectId> --out=<file.pdf>`: write the PDF and quit, without opening a window. */
const cliArg = (name: string): string | undefined =>
  process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const exportProject = cliArg('export-bug-report');

app.setName('MobPilot');
// Separate profile (e2e tests, side-by-side installs). Must run before 'ready'.
if (process.env['MOBPILOT_USER_DATA']) app.setPath('userData', resolve(process.env['MOBPILOT_USER_DATA']));

const isDev = !app.isPackaged;
const token = randomBytes(24).toString('hex');
let server: (MobPilotServer & { url: string }) | null = null;
let serverError: string | null = null;
let win: BrowserWindow | null = null;
/** Files and folders the user picked in a native dialog; the API accepts these as host paths. */
const grants = new PathGrants();
const workspaceRoot = (): string => join(app.getPath('userData'), 'workspace');

/** Resources live next to app.asar when packaged, in the repo in dev. */
const resources = (...p: string[]): string =>
  isDev ? resolve(__dirname, '../..', ...p) : join(process.resourcesPath, ...p);

const runtimeDir = process.env['MOBPILOT_RUNTIME_DIR'] ?? resources('runtime');
const mcpServerPath = process.env['MOBPILOT_MCP_PATH']
  ?? (isDev ? resolve(__dirname, '../../../../packages/mcp-server/dist/bundle.mjs') : join(process.resourcesPath, 'mcp-server', 'bundle.mjs'));
const iconPath = isDev ? resolve(__dirname, '../../build/icon.png') : join(process.resourcesPath, 'icon.png');
// The window icon in dark mode: the designer's white mark (the colour mark sinks into a dark title bar).
const darkIconPath = isDev ? resolve(__dirname, '../../build/icon-dark.png') : join(process.resourcesPath, 'icon-dark.png');

/** Electron's own binary doubles as Node for the MCP server, Appium and test runners. */
const nodeEnv = { ELECTRON_RUN_AS_NODE: '1' };

/**
 * OS-keychain encryption for integration tokens. safeStorage only reports
 * availability after 'ready' on Linux/Windows, so this must be built in boot().
 */
function unavailableEncrypt(): string {
  throw Object.assign(
    new Error('This computer has no OS-level encryption available (on Linux, install and unlock a keyring such as GNOME Keyring or KWallet), so MobPilot will not store tokens.'),
    { name: 'UnavailableError' },
  );
}

function secretCodec(): SecretCodec {
  if (!safeStorage.isEncryptionAvailable()) {
    // Refuse rather than silently saving tokens in plain text. Values saved by older
    // versions without encryption can still be read so existing setups keep working.
    console.warn('[mobpilot] OS encryption unavailable — saving integration tokens is disabled');
    return { encrypt: unavailableEncrypt, decrypt: (s) => s };
  }
  return {
    encrypt: (s) => `enc:${safeStorage.encryptString(s).toString('base64')}`,
    decrypt: (s) => (s.startsWith('enc:') ? safeStorage.decryptString(Buffer.from(s.slice(4), 'base64')) : s),
  };
}

async function boot(): Promise<void> {
  const common = {
    pdf: electronPdfRenderer(app.getPath('temp')),
    annotator: electronAnnotator(app.getPath('temp')),
    workspaceRoot: workspaceRoot(),
    isUserChosenPath: (p: string) => grants.has(p),
    logDir: join(app.getPath('userData'), 'logs'),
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
      // Looked up each time: the Codex app's folder changes with its updates.
      findCodexBin: () => process.env['MOBPILOT_CODEX_BIN'] ?? findCodexBin(),
      // The QA playbook (repo .claude/skills/qa-playbook, shipped in resources/qa-skills).
      skillsDir: isDev ? resolve(__dirname, '../../../../.claude/skills') : join(process.resourcesPath, 'qa-skills'),
      // Accounts added in Settings → Agent: one folder each, with its sign-in and conversations.
      accountsDir: join(app.getPath('userData'), 'agent-accounts'),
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
    icon: windowIcon(),
    backgroundColor: windowBackground(),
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
    if (canOpenExternal(url, server?.url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  // The window only ever shows the app; links never navigate it elsewhere.
  win.webContents.on('will-navigate', (e, url) => { if (!canNavigate(url, devUrl)) e.preventDefault(); });
  win.webContents.session.setPermissionRequestHandler((_wc, permission, cb, details) =>
    cb(allowPermission(permission, details as { mediaTypes?: string[]; requestingUrl?: string }, devUrl)));
  if (devUrl) void win.loadURL(devUrl);
  else void win.loadFile(join(__dirname, '../renderer/index.html'));
}

// ─── Theme ───────────────────────────────────────────────────────────────────
// Windows draws the title bar (and native menus and dialogs) from nativeTheme, which otherwise
// follows the OS dark mode. Light is the app's default; the renderer sends the theme picked in
// Settings ('light' | 'dark' | 'system') when it starts and whenever it changes.
nativeTheme.themeSource = 'light';
function windowBackground(): string {
  return nativeTheme.shouldUseDarkColors ? '#0e0b1e' : '#f7f6fb'; // --bg of each theme (index.css)
}
/** Colour mark on light, white mark on dark (falls back to the colour mark if the file is missing). */
function windowIcon(): string | undefined {
  const path = nativeTheme.shouldUseDarkColors && existsSync(darkIconPath) ? darkIconPath : iconPath;
  return existsSync(path) ? path : undefined;
}
/** Background and title-bar icon follow the theme. setIcon exists on Windows and Linux only. */
function applyThemeToWindow(): void {
  if (!win || win.isDestroyed()) return;
  win.setBackgroundColor(windowBackground());
  const icon = windowIcon();
  if (icon && process.platform !== 'darwin') win.setIcon(icon);
}
ipcMain.on('mobpilot:theme', (_e, source: unknown) => {
  if (source !== 'light' && source !== 'dark' && source !== 'system') return;
  nativeTheme.themeSource = source;
  applyThemeToWindow();
});
// With "System", Windows switching between light and dark changes the theme without the renderer.
nativeTheme.on('updated', applyThemeToWindow);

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
  return r.canceled ? null : grants.grant(r.filePaths[0]);
});
ipcMain.handle('mobpilot:choose-file', async (_e, title: string, extensions: string[]) => {
  const r = await dialog.showOpenDialog(win!, { title, properties: ['openFile'], filters: extensions.length ? [{ name: 'Files', extensions }] : [] });
  return r.canceled ? null : grants.grant(r.filePaths[0]);
});
ipcMain.handle('mobpilot:show-item', (_e, p: string) => {
  if (canShowItem(p, workspaceRoot(), grants)) shell.showItemInFolder(p);
});
ipcMain.handle('mobpilot:open-path', (_e, p: string) => {
  // Only uploaded document types inside the workspace: never executables or other folders.
  if (!canOpenPath(p, workspaceRoot())) return 'This file type or location cannot be opened from MobPilot.';
  return shell.openPath(p);
});
ipcMain.handle('mobpilot:open-external', (_e, url: string) => {
  if (canOpenExternal(url, server?.url)) return shell.openExternal(url);
  return undefined;
});
ipcMain.handle('mobpilot:open-trace', (_e, tracePath: string) => {
  if (!canOpenTrace(tracePath, workspaceRoot())) return;
  const cli = join(runtimeDir, 'node_modules', '@playwright', 'test', 'cli.js');
  const child = spawn(process.execPath, [cli, 'show-trace', tracePath], { env: { ...process.env, ...nodeEnv }, detached: true, stdio: 'ignore' });
  child.on('error', () => {});
  child.unref();
});

async function runExport(projectId: string): Promise<number> {
  const out = resolve(cliArg('out') ?? `bug-report-${projectId}.pdf`);
  try {
    await boot();
    // `--export-bug-report=all` exports every project, grouped by project.
    const path = projectId === 'all' ? '/api/v1/reports/bugs.pdf' : `/api/v1/projects/${encodeURIComponent(projectId)}/reports/bugs.pdf`;
    const res = await fetch(`${server!.url}${path}`, { headers: { 'x-mobpilot-token': token } });
    if (!res.ok) throw new Error(`${res.status}: ${(await res.text()).slice(0, 300)}`);
    await writeFile(out, Buffer.from(await res.arrayBuffer()));
    console.log(`[mobpilot] bug report written to ${out}`);
    return 0;
  } catch (e) {
    console.error(`[mobpilot] bug report export failed: ${(e as Error).message}`);
    return 1;
  } finally {
    await server?.app.close().catch(() => undefined);
  }
}

if (exportProject) {
  // Headless export: no window, exits with 0 on success.
  if (!app.requestSingleInstanceLock()) {
    console.error('[mobpilot] close the MobPilot window before exporting from the command line.');
    app.exit(1);
  } else {
    // The hidden PDF window is the only window; closing it must not quit the app mid-export.
    app.on('window-all-closed', () => { /* stay alive until runExport finishes */ });
    void app.whenReady().then(async () => app.exit(await runExport(exportProject)));
  }
} else if (!app.requestSingleInstanceLock()) {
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
    // Dev builds: prove the labelled-highlight renderer works inside the running app.
    if (isDev) setTimeout(() => { void annotatorSelfCheck(); }, 5000);
  });

  /** Labels a phone-sized blank image and reports how long it took and the output size. */
  async function annotatorSelfCheck(): Promise<void> {
    const [w, h] = [1080, 2400];
    const png = nativeImage.createFromBitmap(Buffer.alloc(w * h * 4, 255), { width: w, height: h }).toPNG();
    const started = Date.now();
    const result = await Promise.race([
      electronAnnotator(app.getPath('temp'))(png, [{ x: 100, y: 1800, width: 880, height: 90, shape: 'rect', label: 'self-check' }])
        .then((out) => `ok, ${out.readUInt32BE(16)}x${out.readUInt32BE(20)}`, (e: Error) => `FAILED: ${e.message}`),
      new Promise<string>((r) => setTimeout(() => r('TIMED OUT after 20 s'), 20_000)),
    ]);
    console.log(`[mobpilot] annotator self-check: ${result} (${Date.now() - started} ms)`);
  }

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
