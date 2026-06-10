import { join, resolve } from 'node:path';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { app, BrowserWindow, ipcMain } from 'electron';
import type { FastifyInstance } from 'fastify';
import { DeviceEngine } from '@mobpilot/core-engine';
import { startServer } from '@mobpilot/http-api';
import { buildMcpConfig, buildClaudeArgs } from '@mobpilot/ai-orchestrator';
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

/**
 * Resolves the `claude` CLI to an absolute path. The Electron GUI process can't be
 * trusted to have the user's full PATH, so we check the locations the official
 * installers use before falling back to the bare name.
 */
function resolveClaudeBin(): string {
  const home = app.getPath('home');
  const candidates = process.platform === 'win32'
    ? [
        join(home, '.local', 'bin', 'claude.exe'),       // standalone installer
        join(home, '.local', 'bin', 'claude.cmd'),
        join(process.env['APPDATA'] ?? '', 'npm', 'claude.cmd'), // npm -g
        join(home, 'AppData', 'Roaming', 'npm', 'claude.cmd'),
      ]
    : [
        join(home, '.local', 'bin', 'claude'),
        '/usr/local/bin/claude',
        '/opt/homebrew/bin/claude',
      ];
  for (const c of candidates) {
    if (c && existsSync(c)) {
      console.log('[mobpilot] resolved claude bin:', c);
      return c;
    }
  }
  console.log('[mobpilot] claude bin not found in known locations; falling back to PATH');
  return 'claude';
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
      // Allow the renderer to fetch the embedded localhost API from any origin
      // (dev: http://localhost:5173 → http://127.0.0.1:8686; prod: file:// → http://127.0.0.1:8686).
      // This is safe because all traffic stays on 127.0.0.1.
      webSecurity: false,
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

  // Resolve claude to an ABSOLUTE path. The Electron GUI process does not reliably
  // inherit the user's interactive PATH, so a bare `claude` (resolved via PATH by
  // cmd.exe) fails with "The system cannot find the file specified" — most often
  // because the standalone installer drops claude.exe in ~/.local/bin, which the
  // GUI-launched process's PATH omits. We probe the well-known install locations
  // and fall back to the bare name (works when launched from a terminal with PATH).
  const defaultClaudeBin = resolveClaudeBin();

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
  // Opens a visible cmd.exe terminal running `claude` with the mobpilot MCP wired up.
  // The goal text is piped via a temp file so the agent starts immediately.
  // We write a .bat file to avoid Windows cmd.exe nested-quote parsing failures —
  // passing `start "title" cmd.exe /k "command with quotes"` as a single string
  // causes cmd.exe to misparse the title as the program name.
  ipcMain.handle('agent:openTerminal', async (_e, goal: string) => {
    const dir = mkdtempSync(join(tmpdir(), 'mobpilot-term-'));
    const mcpConfigPath = join(dir, 'mcp.json');
    const goalPath = join(dir, 'goal.txt');
    const batPath = join(dir, 'run.bat');
    const mcpCfg = buildMcpConfig(mcpServerPath, 'http://127.0.0.1:8686', {
      command: process.execPath,
      extraEnv: { ELECTRON_RUN_AS_NODE: '1' },
    });
    writeFileSync(mcpConfigPath, JSON.stringify(mcpCfg));
    const userMsg = JSON.stringify({ type: 'user', message: { role: 'user', content: goal } });
    writeFileSync(goalPath, userMsg + '\n');
    const claudeArgs = buildClaudeArgs(mcpConfigPath);
    // Replace --output-format stream-json with text so the terminal is readable
    const termArgs = claudeArgs.map((a) => a === 'stream-json' ? 'text' : a);
    // Quote each arg for cmd.exe: the --append-system-prompt value is a long string
    // full of spaces, so an unquoted join would split it into dozens of bogus args.
    // The prompt contains no double-quotes (it uses apostrophes), so simple wrapping
    // is safe; we still escape any " as "" defensively.
    const quote = (a: string): string => `"${a.replace(/"/g, '""')}"`;
    // Use the absolute claude path (the spawned cmd window inherits Electron's PATH,
    // which omits ~/.local/bin where the standalone installer puts claude.exe).
    const claudeCmd = quote(defaultClaudeBin);
    const argsLine = termArgs.map(quote).join(' ');
    // Strip characters that would break batch file echo/pipe lines
    const goalPreview = goal.replace(/["%&|<>^]/g, '').slice(0, 100);
    const bat = [
      '@echo off',
      'title MobPilot Agent',
      `echo Goal: ${goalPreview}`,
      'echo.',
      `type "${goalPath}" | ${claudeCmd} ${argsLine}`,
      'echo.',
      'echo Run complete.',
      'pause',
    ].join('\r\n');
    writeFileSync(batPath, bat, 'utf8');
    // Pass each token as a separate spawn arg so Node.js handles Windows quoting
    // correctly — no nested double-quote escaping needed.
    spawn('cmd.exe', ['/c', 'start', 'MobPilot Agent', 'cmd.exe', '/k', batPath], {
      shell: false,
      detached: true,
      stdio: 'ignore',
    }).unref();
    return { ok: true };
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
