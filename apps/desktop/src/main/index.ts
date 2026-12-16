import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { hostname } from 'node:os';
import { join, resolve } from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, nativeTheme, powerMonitor, safeStorage, shell, type IpcMainInvokeEvent } from 'electron';
import { startServer, type MobPilotServer, type SecretCodec } from '@mobpilot/http-api';
import { findClaudeBin, findCodexBin } from '@mobpilot/doctor';
import { PathGrants, allowPermission, canNavigate, canOpenExternal, canOpenPath, canOpenTrace, canShowItem, isServerPage, serverAddress } from './policy';
import { electronPdfRenderer } from './pdf';
import { electronAnnotator } from './annotate';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { CloudSession, type FormResult } from './cloud-session';
import { sessionStore, type StoreCodec } from './session-store';
import { AccessController, type AccessView } from './access-controller';
import { trustedKeys } from './permit';
import { Updater, type ApplyResult } from './updater/updater';
import { aptCommand, detectInstall, runPkexec, startWindowsInstaller, windowsInstallerArgs } from './updater/install';
import type { ReleaseManifest } from './updater/release';
import type { UpdateView } from '@mobpilot/shared';

/** `--export-bug-report=<projectId> --out=<file.pdf>`: write the PDF and quit, without opening a window. */
const cliArg = (name: string): string | undefined =>
  process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const exportProject = cliArg('export-bug-report');

app.setName('MobPilot');
// Separate profile (e2e tests, side-by-side installs). Must run before 'ready'.
if (process.env['MOBPILOT_USER_DATA']) app.setPath('userData', resolve(process.env['MOBPILOT_USER_DATA']));

const isDev = !app.isPackaged;
/** The dev server's page; packaged builds always load their own files. */
const devUrl = isDev ? process.env['ELECTRON_RENDERER_URL'] : undefined;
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

// ─── Signing in (the office server) ─────────────────────────────────────────
// Packaged builds always sign in; development only with MOBPILOT_SIGN_IN=1. The server address and the permit's
// public keys are built in (electron.vite.config.ts); packaging refuses a build without them.
const signInOn = !isDev || process.env['MOBPILOT_SIGN_IN'] === '1';
const accountDir = (): string => join(app.getPath('userData'), 'account');
let serverUrl = '';
let cloud: CloudSession | null = null;
/** Tells the window when the state changes (never a token). */
const sendView = (view: AccessView): void => { if (win && !win.isDestroyed()) win.webContents.send('mobpilot:access', view); };
/** Without sign-in (development), always open; replaced in startSignIn(). */
let controller = new AccessController({ cloud: null, api: () => server, server: () => serverUrl, push: pushView });
let wasSignedIn = false;
/** The window's view, and an update check right after signing in. */
function pushView(view: AccessView): void {
  sendView(view);
  const signedIn = view.state.kind === 'signed_in';
  if (signedIn && !wasSignedIn) void updater?.check();
  wasSignedIn = signedIn;
}

/** The address chosen on the sign-in screen, else the one built in. */
async function loadServerUrl(): Promise<string> {
  try {
    const saved = JSON.parse(await readFile(join(accountDir(), 'server.json'), 'utf8')) as { url?: unknown };
    const checked = typeof saved.url === 'string' ? serverAddress(saved.url) : null;
    if (checked?.ok) return checked.url;
  } catch { /* none saved */ }
  const built = serverAddress(__MOBPILOT_SERVER_URL__);
  return built.ok ? built.url : '';
}

/** The keychain for the saved sign-in, or null when this computer has none (Linux without a keyring). */
async function keychain(): Promise<StoreCodec | null> {
  if (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text') return null;
  if (!(await safeStorage.isAsyncEncryptionAvailable().catch(() => false))) return null;
  return {
    encrypt: (text) => safeStorage.encryptStringAsync(text),
    decrypt: async (data) => (await safeStorage.decryptStringAsync(data)).result,
  };
}

async function startSignIn(): Promise<void> {
  if (!signInOn) return;
  serverUrl = await loadServerUrl();
  const keys = __MOBPILOT_PERMIT_KEYS__.split(/[\s,]+/).filter(Boolean);
  const codec = await keychain();
  if (!codec) console.warn('[mobpilot] no keychain: the sign-in is kept until MobPilot closes');
  cloud = new CloudSession({
    server: () => serverUrl,
    publicKeys: keys,
    store: sessionStore(join(accountDir(), 'session.json'), codec),
    device: { name: hostname(), platform: process.platform, version: app.getVersion() },
    onChange: () => controller.update(),
  });
  if (cloud.unconfigured) console.warn('[mobpilot] no permit keys built in: nobody can sign in (set MOBPILOT_PERMIT_KEYS when building)');
  controller = new AccessController({ cloud, api: () => server, server: () => serverUrl, push: pushView, computer: hostname() });
  await cloud.restore();
}

// ─── Updates (the office server) ────────────────────────────────────────────
// Checked at start, after signing in and every hour; downloaded and checked against the release key built in
// (MOBPILOT_RELEASE_KEYS); installed when the person asks. Checking needs no sign-in, so a copy whose
// sign-in broke can still get the fix.
let updater: Updater | null = null;
/** Windows: the installer to start once MobPilot has closed its local server and helpers. */
let pendingInstaller: { file: string; args: string[] } | null = null;
const sendUpdate = (view: UpdateView): void => { if (win && !win.isDestroyed()) win.webContents.send('mobpilot:update', view); };

async function applyUpdate(file: string, manifest: ReleaseManifest): Promise<ApplyResult> {
  if (process.platform === 'win32') {
    pendingInstaller = { file, args: windowsInstallerArgs(process.execPath, process.env) };
    setImmediate(() => app.quit());
    return { kind: 'quitting' };
  }
  const r = await runPkexec(resources('linux', 'mobpilot-update.sh'), file, manifest.sha512, existsSync);
  if (r.kind === 'done') {
    app.relaunch();
    setImmediate(() => app.quit());
    return { kind: 'quitting' };
  }
  if (r.kind === 'refused') return { kind: 'manual', command: aptCommand(file), problem: 'The password prompt was closed. Try again, or install it from a terminal.' };
  if (r.kind === 'no_pkexec') return { kind: 'manual', command: aptCommand(file), problem: "This computer can't ask for the admin password, so install the update from a terminal." };
  return { kind: 'failed', message: r.message };
}

async function startUpdates(): Promise<void> {
  if (!signInOn) return;
  const keys = trustedKeys(__MOBPILOT_RELEASE_KEYS__.split(/[\s,]+/).filter(Boolean));
  if (!keys.length) console.warn('[mobpilot] no release keys built in: updates are off (set MOBPILOT_RELEASE_KEYS when building)');
  const install = detectInstall({ platform: process.platform, execPath: process.execPath, env: process.env, exists: existsSync, packaged: app.isPackaged });
  updater = new Updater({
    server: () => serverUrl, keys, current: app.getVersion(), platform: process.platform, arch: process.arch,
    kind: install.kind, dir: join(app.getPath('userData'), 'updates'), apply: applyUpdate, onChange: sendUpdate,
  });
  await updater.readOutcome();
}

/**
 * Checks with the server: now, on wake, on window focus, and every minute a light check that the session still
 * stands (a refresh when the access token is due, about every 15 minutes). The clock is read every minute.
 */
function scheduleChecks(): void {
  if (updater) {
    setTimeout(() => { void updater?.check(); }, 5_000);
    setInterval(() => { void updater?.check(); }, 60 * 60_000);
  }
  if (!cloud) return;
  void cloud.check();
  setInterval(() => { void controller.tick(); }, 60_000);
  setInterval(() => { void cloud?.ping(); }, 60_000);
  powerMonitor.on('resume', () => { void cloud?.check(); });
}

async function boot(): Promise<void> {
  await startSignIn();
  await startUpdates().catch((e: unknown) => console.error('[mobpilot] updates failed to start', e));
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
    // Signed out or locked: the local API refuses everything and no agent starts.
    access: { isOpen: () => controller.isOpen() },
  };
  try {
    server = await startServer({ ...common, port: 8686 });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw e;
    // Another MobPilot (or anything else) owns 8686 — take any free port.
    server = await startServer({ ...common, port: 0 });
  }
  console.log(`[mobpilot] API ${server.url} · runtime ${runtimeDir} · mcp ${mcpServerPath}${signInOn ? ` · sign-in ${serverUrl || '(no server address)'}` : ''}`);
  controller.update();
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
  // Back at the window: a check with the server, at most once a minute.
  win.on('focus', () => { void cloud?.checkSoon(); });
  // External links open in the user's browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (canOpenExternal(url, server?.url) || isServerPage(url, serverUrl)) void shell.openExternal(url);
    return { action: 'deny' };
  });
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
    signIn: signInOn,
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
  if (canOpenExternal(url, server?.url) || isServerPage(url, serverUrl)) return shell.openExternal(url);
  return undefined;
});

// ─── IPC: signing in. Only the main window's own page may call these; tokens never cross. ───
const fromApp = (e: IpcMainInvokeEvent): boolean =>
  !!win && !win.isDestroyed() && e.sender === win.webContents && canNavigate(e.senderFrame?.url ?? '', devUrl);
const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v.length <= max ? v : null);
const NOT_ALLOWED: FormResult = { ok: false, message: 'Not allowed.' };
const NO_SIGN_IN: FormResult = { ok: false, message: 'This build of MobPilot has no sign-in.' };

ipcMain.handle('mobpilot:access:get', (e) => (fromApp(e) ? controller.view() : null));
ipcMain.handle('mobpilot:access:sign-in', async (e, email: unknown, password: unknown): Promise<FormResult> => {
  if (!fromApp(e)) return NOT_ALLOWED;
  if (!cloud) return NO_SIGN_IN;
  const em = text(email, 320)?.trim();
  const pw = text(password, 1024);
  if (!em) return { ok: false, message: 'Enter your email', field: 'email' };
  if (!pw) return { ok: false, message: 'Enter your password', field: 'password' };
  if (!serverUrl) return { ok: false, message: 'Set the server address first.' };
  return cloud.signIn(em, pw);
});
ipcMain.handle('mobpilot:access:forgot-password', async (e, email: unknown): Promise<FormResult> => {
  if (!fromApp(e)) return NOT_ALLOWED;
  if (!cloud) return NO_SIGN_IN;
  const em = text(email, 320)?.trim();
  if (!em) return { ok: false, message: 'Enter your email first', field: 'email' };
  if (!serverUrl) return { ok: false, message: 'Set the server address first.' };
  return cloud.forgotPassword(em);
});
ipcMain.handle('mobpilot:access:change-password', async (e, current: unknown, next: unknown): Promise<FormResult> => {
  if (!fromApp(e)) return NOT_ALLOWED;
  if (!cloud) return NO_SIGN_IN;
  const cur = text(current, 1024);
  const nxt = text(next, 1024);
  if (!cur) return { ok: false, message: 'Enter your current password', field: 'current' };
  if (!nxt) return { ok: false, message: 'Enter a new password', field: 'next' };
  return cloud.changePassword(cur, nxt);
});
ipcMain.handle('mobpilot:access:sign-out', async (e) => {
  if (fromApp(e)) await cloud?.signOut();
});
ipcMain.handle('mobpilot:access:check', async (e) => {
  if (!fromApp(e)) return null;
  await cloud?.check();
  controller.update();
  return controller.view();
});
ipcMain.handle('mobpilot:access:set-server', async (e, input: unknown): Promise<FormResult> => {
  if (!fromApp(e)) return NOT_ALLOWED;
  if (!cloud) return NO_SIGN_IN;
  const checked = serverAddress(text(input, 300) ?? '');
  if (!checked.ok) return { ok: false, message: checked.problem };
  serverUrl = checked.url;
  await mkdir(accountDir(), { recursive: true });
  await writeFile(join(accountDir(), 'server.json'), JSON.stringify({ url: serverUrl }));
  controller.update();
  void cloud.check();
  void updater?.check();
  return { ok: true };
});

// ─── IPC: updates. The window sees the state and asks to install; it never names a file. ───
ipcMain.handle('mobpilot:update:get', (e) => (fromApp(e) ? updater?.view() ?? null : null));
ipcMain.handle('mobpilot:update:check', async (e) => (fromApp(e) && updater ? updater.check() : null));
ipcMain.handle('mobpilot:update:install', async (e) => (fromApp(e) && updater ? updater.install() : null));
ipcMain.handle('mobpilot:update:dismiss', (e) => { if (fromApp(e)) updater?.dismissOutcome(); });
/** What installing would stop: agents, script runs and recordings. */
ipcMain.handle('mobpilot:update:activity', (e) => (fromApp(e) && server ? server.activity() : { agents: 0, runs: 0, recordings: 0 }));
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
    scheduleChecks();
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
  // The local server and its helpers have stopped: the installer can replace the files now.
  app.on('will-quit', () => {
    if (!pendingInstaller) return;
    const { file, args } = pendingInstaller;
    pendingInstaller = null;
    try { startWindowsInstaller(file, args); } catch (err) { console.error('[mobpilot] the update installer did not start', err); }
  });
}
