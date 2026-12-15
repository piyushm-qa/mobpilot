import { execFile, spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { DoctorCheck } from '@mobpilot/shared';

export interface ExecResult { ok: boolean; stdout: string; stderr: string }
export type Exec = (cmd: string, args: string[], opts?: { env?: NodeJS.ProcessEnv; timeoutMs?: number }) => Promise<ExecResult>;

export const realExec: Exec = (cmd, args, opts = {}) =>
  new Promise((resolve) => {
    // .cmd shims need cmd.exe, which splits unquoted paths at spaces (C:\Users\John Doe\…).
    const shell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(cmd);
    const q = (a: string) => (shell && /[\s&()^|<>"]/.test(a) ? `"${a.replace(/"/g, '""')}"` : a);
    execFile(q(cmd), args.map(q), { timeout: opts.timeoutMs ?? 15_000, env: opts.env ?? process.env, windowsHide: true, shell },
      (err, stdout, stderr) => resolve({ ok: !err, stdout: String(stdout), stderr: String(stderr || (err?.message ?? '')) }));
  });

export interface DoctorContext {
  claudeBin: string;
  adbBin: string;
  emulatorBin: string;
  androidHome?: string;
  /** go-ios, for iPhones. Missing = the iPhone checks are skipped. */
  goIosBin?: string;
  /** Bundle ID WebDriverAgent was signed with (settings); empty = Appium's default. */
  wdaBundleId?: string;
  /** Node binary used to run the runtime (Electron in RUN_AS_NODE mode). */
  nodeBin: string;
  nodeEnv: Record<string, string>;
  runtimeDir: string;
  exec?: Exec;
  /** Overridable for tests. */
  home?: string;
  fileExists?: (p: string) => boolean;
}

const first = (s: string): string => s.split('\n').map((l) => l.trim()).find(Boolean) ?? '';

/** Locates a JDK: JAVA_HOME, else the java on PATH resolved via -XshowSettings. */
export async function detectJavaHome(exec: Exec = realExec): Promise<string | undefined> {
  const env = process.env['JAVA_HOME'];
  if (env && existsSync(join(env, 'bin'))) return env;
  const r = await exec('java', ['-XshowSettings:properties', '-version']);
  const m = /java\.home = (.+)/.exec(r.stderr + r.stdout);
  return m ? m[1]!.trim() : undefined;
}

/**
 * Reads `export ANDROID_HOME=…` / `ANDROID_SDK_ROOT=…` from shell profiles. Apps
 * started from a desktop icon don't load ~/.bashrc, so env vars set there are lost.
 */
export function sdkFromShellProfiles(home = homedir(), read: (p: string) => string | undefined = readText): string | undefined {
  for (const f of ['.bashrc', '.zshrc', '.profile', '.bash_profile', '.zprofile', '.zshenv']) {
    const text = read(join(home, f));
    if (!text) continue;
    const m = [...text.matchAll(/^\s*(?:export\s+)?(?:ANDROID_HOME|ANDROID_SDK_ROOT)\s*=\s*["']?([^"'\n#]+?)["']?\s*(?:#.*)?$/gm)].pop();
    if (m?.[1]) return m[1].trim().replace(/^~(?=\/|$)/, home).replace(/\$\{?HOME\}?/g, home);
  }
  return undefined;
}

function readText(p: string): string | undefined {
  try { return readFileSync(p, 'utf8'); } catch { return undefined; }
}

/** Finds an Android SDK: shell profiles, then the usual install locations. */
export function guessAndroidHome(home = homedir(), exists: (p: string) => boolean = existsSync): string | undefined {
  const hasTools = (c: string): boolean => exists(join(c, 'platform-tools'));
  const candidates = process.platform === 'win32'
    ? [join(process.env['LOCALAPPDATA'] ?? join(home, 'AppData', 'Local'), 'Android', 'Sdk'), 'C:\\Android\\Sdk', 'C:\\Android', join(home, 'Android', 'Sdk')]
    : process.platform === 'darwin'
      ? [join(home, 'Library', 'Android', 'sdk')]
      : [join(home, 'Android', 'Sdk'), join(home, 'Android', 'sdk'), '/opt/android-sdk', '/usr/lib/android-sdk'];
  const fromProfile = process.platform === 'win32' ? undefined : sdkFromShellProfiles(home);
  return [fromProfile, ...candidates].find((c): c is string => !!c && hasTools(c));
}

/**
 * Locates the Claude Code CLI where its installers put it, for launches whose
 * PATH lacks those folders (desktop icons, the Windows Start menu).
 */
export function findClaudeBin(home = homedir(), exists: (p: string) => boolean = existsSync): string | undefined {
  if (process.platform === 'win32') {
    const appData = process.env['APPDATA'] ?? join(home, 'AppData', 'Roaming');
    return [join(home, '.local', 'bin', 'claude.exe'), join(appData, 'npm', 'claude.cmd'), join(home, '.claude', 'local', 'claude.exe')].find(exists);
  }
  const nvm = join(home, '.nvm', 'versions', 'node');
  let nvmBins: string[] = [];
  try { nvmBins = readdirSync(nvm).sort().reverse().map((v) => join(nvm, v, 'bin', 'claude')); } catch { /* no nvm */ }
  return [
    join(home, '.local', 'bin', 'claude'), join(home, '.claude', 'local', 'claude'), join(home, '.npm-global', 'bin', 'claude'),
    '/usr/local/bin/claude', '/opt/homebrew/bin/claude', '/usr/bin/claude', ...nvmBins,
  ].find(exists);
}

/** What `findCodexBin` looks at; tests pass their own. */
export interface FileLookup {
  exists?: (p: string) => boolean;
  list?: (dir: string) => string[];
  /** When a file last changed (ms); 0 when unknown. */
  mtime?: (p: string) => number;
}

/**
 * Locates Codex, OpenAI's coding agent, for MobPilot's Codex agents. An installed CLI comes first (npm's real
 * codex.exe rather than its codex.cmd launcher, then PATH); else the copy inside the Codex app or OpenAI's VS Code
 * extension, the newest one, because their folders change with every update. Undefined when there is none.
 */
export function findCodexBin(home = homedir(), files: FileLookup = {}, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string | undefined {
  const exists = files.exists ?? existsSync;
  const list = files.list ?? ((dir: string): string[] => { try { return readdirSync(dir); } catch { return []; } });
  const mtime = files.mtime ?? ((p: string): number => { try { return statSync(p).mtimeMs; } catch { return 0; } });
  const win = platform === 'win32';
  const exe = win ? 'codex.exe' : 'codex';
  const sep = win ? ';' : ':';
  const newest = (paths: string[]): string | undefined => paths.filter(exists).sort((a, b) => mtime(b) - mtime(a))[0];

  // npm: the real binary inside the package (either layout), else its launcher.
  const npmRoot = win ? join(env['APPDATA'] ?? join(home, 'AppData', 'Roaming'), 'npm') : join(home, '.npm-global');
  const pkg = join(npmRoot, ...(win ? [] : ['lib']), 'node_modules', '@openai', 'codex');
  const vendored = (dir: string): string[] => list(join(dir, 'vendor')).map((triple) => join(dir, 'vendor', triple, 'codex', exe));
  const npmNative = newest([...vendored(pkg), ...list(join(pkg, 'node_modules', '@openai')).flatMap((p) => vendored(join(pkg, 'node_modules', '@openai', p)))]);
  if (npmNative) return npmNative;
  const launcher = join(npmRoot, win ? 'codex.cmd' : join('bin', 'codex'));
  if (exists(launcher)) return launcher;

  const onPath = (env['PATH'] ?? env['Path'] ?? '').split(sep).filter(Boolean).map((d) => join(d, exe)).find(exists);
  if (onPath) return onPath;
  if (!win) {
    const usual = ['/opt/homebrew/bin/codex', '/usr/local/bin/codex', join(home, '.local', 'bin', 'codex')].find(exists);
    if (usual) return usual;
  }

  // The Codex app (Windows) and the VS Code-family extensions keep their own copy.
  const appBin = join(env['LOCALAPPDATA'] ?? join(home, 'AppData', 'Local'), 'OpenAI', 'Codex', 'bin');
  const app = win ? list(appBin).map((d) => join(appBin, d, exe)) : [];
  const extensions = ['.vscode', '.vscode-insiders', '.cursor', '.windsurf'].flatMap((editor) => {
    const dir = join(home, editor, 'extensions');
    return list(dir).filter((d) => d.startsWith('openai.chatgpt-')).flatMap((d) => list(join(dir, d, 'bin')).map((b) => join(dir, d, 'bin', b, exe)));
  });
  return newest([...app, ...extensions]);
}

/** Whether Claude Code can run agents (Settings → Agent): found, runnable and signed in. */
export async function claudeStatus(bin: string, opts: { exec?: Exec; home?: string; exists?: (p: string) => boolean } = {}): Promise<{ ready: boolean; detail: string; version?: string; path: string }> {
  const r = await (opts.exec ?? realExec)(bin, ['--version']);
  if (!r.ok) return { ready: false, detail: 'Not found. Install Claude Code, or set its path below.', path: bin };
  const version = /\d+\.\d+\.\d+\S*/.exec(first(r.stdout))?.[0];
  const signedIn = claudeCredentialsPresent(opts.home ?? homedir(), opts.exists ?? existsSync);
  return {
    ready: signedIn,
    detail: signedIn ? 'Ready' : 'Not signed in. Open a terminal, run claude and sign in.',
    ...(version ? { version } : {}),
    path: bin,
  };
}

function claudeCredentialsPresent(home: string, exists: (p: string) => boolean): boolean {
  if (process.env['ANTHROPIC_API_KEY'] || process.env['CLAUDE_CODE_OAUTH_TOKEN']) return true;
  // macOS keeps the OAuth token in the keychain; treat a config dir as "probably logged in".
  if (process.platform === 'darwin') return exists(join(home, '.claude'));
  return exists(join(home, '.claude', '.credentials.json'));
}

export function playwrightBrowsersDir(home = homedir()): string {
  if (process.env['PLAYWRIGHT_BROWSERS_PATH']) return process.env['PLAYWRIGHT_BROWSERS_PATH'];
  if (process.platform === 'win32') return join(process.env['LOCALAPPDATA'] ?? join(home, 'AppData', 'Local'), 'ms-playwright');
  if (process.platform === 'darwin') return join(home, 'Library', 'Caches', 'ms-playwright');
  return join(home, '.cache', 'ms-playwright');
}

function hasChromium(dir: string): boolean {
  try {
    return readdirSync(dir).some((d) => /^chromium(_headless_shell)?-\d+$/.test(d));
  } catch {
    return false;
  }
}

type OS = 'win32' | 'darwin' | 'linux';
const osOf = (p: NodeJS.Platform): OS => (p === 'win32' || p === 'darwin' ? p : 'linux');

/**
 * Install / fix instructions per check, written for the OS MobPilot runs on.
 * Markdown: links open in the system browser, code spans are copy-paste ready.
 */
export function helpFor(platform: NodeJS.Platform = process.platform) {
  const os = osOf(platform);
  const pick = (m: Record<OS, string>): string => m[os];
  return {
    claude: pick({
      linux: 'Install **Claude Code** (no Node.js needed):\n\n`curl -fsSL https://claude.ai/install.sh | bash`\n\nor with Node 18+: `npm install -g @anthropic-ai/claude-code`. Then open a terminal, run `claude` and sign in. If MobPilot still can\'t find it, set the full path (usually `~/.local/bin/claude`) in **Settings → Agent**. [Install guide](https://docs.anthropic.com/en/docs/claude-code/setup)',
      darwin: 'Install **Claude Code**: `curl -fsSL https://claude.ai/install.sh | bash` (or `brew install --cask claude-code`). Then run `claude` in Terminal and sign in. [Install guide](https://docs.anthropic.com/en/docs/claude-code/setup)',
      win32: 'Install **Claude Code**. In **PowerShell** run:\n\n`irm https://claude.ai/install.ps1 | iex`\n\nor with Node 18+: `npm install -g @anthropic-ai/claude-code`. Then open a new terminal, run `claude` and sign in. If MobPilot can\'t find it, set the path in **Settings → Agent**, e.g. `%USERPROFILE%\\.local\\bin\\claude.exe` or `%APPDATA%\\npm\\claude.cmd`. [Install guide](https://docs.anthropic.com/en/docs/claude-code/setup)',
    }),
    claudeAuth: 'Open a terminal, run `claude` and complete the sign-in in your browser (Claude Pro/Max/Team or an Anthropic Console account). MobPilot reuses that login, so you don\'t need an API key.',
    adb: pick({
      linux: 'Install **Android SDK Platform-Tools** (adb):\n\n1. [Download platform-tools for Linux](https://dl.google.com/android/repository/platform-tools-latest-linux.zip) and unzip it into a folder, e.g. `~/Android/Sdk/` → `~/Android/Sdk/platform-tools/adb`.\n2. Set **Android SDK location** above to `~/Android/Sdk`.\n\nAlready have Android Studio? Its SDK is usually `~/Android/Sdk`. Quick alternative: `sudo apt install adb`.',
      darwin: 'Install **Platform-Tools**: [download for macOS](https://dl.google.com/android/repository/platform-tools-latest-darwin.zip), unzip into `~/Library/Android/sdk/`, then set **Android SDK location** to that folder. Or `brew install --cask android-platform-tools`.',
      win32: 'Install **Android SDK Platform-Tools** (adb):\n\n1. [Download platform-tools for Windows](https://dl.google.com/android/repository/platform-tools-latest-windows.zip).\n2. Unzip it to `C:\\Android\\` so you get `C:\\Android\\platform-tools\\adb.exe`.\n3. Set **Android SDK location** above to `C:\\Android`.\n\nWith Android Studio installed, the SDK is usually `%LOCALAPPDATA%\\Android\\Sdk`. Physical phones on Windows may also need the [OEM USB driver](https://developer.android.com/studio/run/oem-usb).',
    }),
    sdk: pick({
      linux: 'Point MobPilot at your Android SDK folder (the one containing `platform-tools/`) with **Android SDK location** above. Don\'t have one? Install [Android Studio](https://developer.android.com/studio) (includes the emulator) or just the [platform-tools](https://developer.android.com/tools/releases/platform-tools).',
      darwin: 'Set **Android SDK location** above (usually `~/Library/Android/sdk`). Get it with [Android Studio](https://developer.android.com/studio).',
      win32: 'Set **Android SDK location** above. With Android Studio it is usually `%LOCALAPPDATA%\\Android\\Sdk`. Get it with [Android Studio](https://developer.android.com/studio), or the standalone [platform-tools](https://developer.android.com/tools/releases/platform-tools).',
    }),
    java: pick({
      linux: 'Install **JDK 17** (needed by Appium\'s UiAutomator2 driver):\n\n`sudo apt install openjdk-17-jdk`\n\nor download [Eclipse Temurin 17](https://adoptium.net/temurin/releases/?version=17). Restart MobPilot afterwards.',
      darwin: 'Install **JDK 17**: `brew install --cask temurin@17` or [download Temurin 17](https://adoptium.net/temurin/releases/?version=17). Restart MobPilot afterwards.',
      win32: 'Install **JDK 17** (needed by Appium\'s UiAutomator2 driver). In PowerShell:\n\n`winget install EclipseAdoptium.Temurin.17.JDK`\n\nor [download the Temurin 17 .msi](https://adoptium.net/temurin/releases/?version=17&os=windows) and tick **"Set JAVA_HOME"** during setup. Restart MobPilot afterwards.',
    }),
    device: pick({
      linux: 'On the phone: **Settings → About phone →** tap **Build number** 7 times, then **Developer options → USB debugging** on. Connect the USB cable and accept **"Allow USB debugging?"**. If it shows as *no permissions*, run `sudo usermod -aG plugdev $USER` and install the udev rules: `sudo apt install android-sdk-platform-tools-common`, then log out and in again. Or start an emulator.',
      darwin: 'Enable **USB debugging** (tap Build number 7×, then Developer options), connect the cable and accept the prompt on the phone. Or start an emulator.',
      win32: 'Enable **USB debugging** (Settings → About phone → tap Build number 7×, then Developer options). Connect the cable and accept **"Allow USB debugging?"**. If Windows doesn\'t detect the phone, install the [Google USB driver](https://developer.android.com/studio/run/win-usb) or your phone maker\'s [OEM driver](https://developer.android.com/studio/run/oem-usb). Or start an emulator.',
    }),
    goIos: 'MobPilot talks to iPhones through **go-ios** (free, MIT licence), which ships with MobPilot. If it is missing, install it with `npm install -g go-ios` or download it from the [go-ios releases](https://github.com/danielpaulus/go-ios/releases), then set its path in **Settings → iPhone**.',
    appleUsb: pick({
      win32: 'Windows needs Apple\'s USB driver to see an iPhone. Install the **Apple Devices** app from the [Microsoft Store](https://apps.microsoft.com/search?query=Apple%20Devices) (or iTunes), then reconnect the iPhone.',
      darwin: 'macOS has Apple\'s USB service built in. Reconnect the iPhone and unlock it.',
      linux: 'Install the iPhone USB service: `sudo apt install usbmuxd` (or your distribution\'s package), then reconnect the iPhone.',
    }),
    iphone: 'Connect the iPhone with a cable, unlock it and tap **Trust** on the pop-up. On iOS 16 and later turn on **Developer Mode** (Settings → Privacy & Security → Developer Mode). The setting appears once a developer app such as WebDriverAgent is installed.',
    wda: '**WebDriverAgent** is the helper app that lets MobPilot read and tap the iPhone screen. Install it once per iPhone in **Settings → iPhone**: choose the `.p12` certificate and the `.mobileprovision` profile your developer gave you (the profile must include this iPhone\'s UDID). Then on the iPhone open Settings → General → VPN & Device Management and trust the developer.',
    emulator: 'Install [Android Studio](https://developer.android.com/studio), open **Device Manager** and create a virtual device (Pixel, API 33+). It then appears under Devices in MobPilot. Optional if you test on a physical phone.',
    playwright: 'Click **Install Chromium** to download the browser Playwright uses (~150 MB, one time).',
    agentDevice: '**agent-device** ships with MobPilot and drives Android phones: screen snapshots with refs, taps, typing, and frame and memory measurements. While it is missing or cannot run, MobPilot drives phones with adb directly, so testing still works. To choose adb on purpose, use **Settings → Drivers**. To restore it, reinstall MobPilot; in a developer checkout run `npm run runtime:install` in `apps/desktop`.',
    agentBrowser: '**agent-browser** ships with MobPilot and drives the live web page: snapshots with refs, clicks, typing, Web Vitals and requests. While it is missing or cannot run, MobPilot drives the page with Playwright, so testing still works. To choose Playwright on purpose, use **Settings → Drivers**. To restore it, reinstall MobPilot; in a developer checkout run `npm run runtime:install` in `apps/desktop`.',
    scrcpy: pick({
      linux: 'Optional external high-FPS mirror: `sudo apt install scrcpy` ([releases](https://github.com/Genymobile/scrcpy/releases)).',
      darwin: 'Optional: `brew install scrcpy`.',
      win32: 'Optional: `winget install Genymobile.scrcpy` or [download the Windows zip](https://github.com/Genymobile/scrcpy/releases).',
    }),
  };
}
const HELP = helpFor();

/** Runs every environment check. Never throws; each failure becomes a check entry. */
export async function runChecks(ctx: DoctorContext): Promise<DoctorCheck[]> {
  const exec = ctx.exec ?? realExec;
  const home = ctx.home ?? homedir();
  const exists = ctx.fileExists ?? existsSync;

  const claude = (async (): Promise<DoctorCheck[]> => {
    const r = await exec(ctx.claudeBin, ['--version']);
    const ver = first(r.stdout);
    const cli: DoctorCheck = r.ok
      ? { id: 'claude', label: 'Claude Code CLI', group: 'agent', required: true, status: 'ok', detail: `Found ${ctx.claudeBin}`, version: ver }
      : { id: 'claude', label: 'Claude Code CLI', group: 'agent', required: true, status: 'error', detail: `\`${ctx.claudeBin}\` not found or not runnable`, help: HELP.claude };
    const loggedIn = claudeCredentialsPresent(home, exists);
    const auth: DoctorCheck = loggedIn
      ? { id: 'claude-auth', label: 'Claude login', group: 'agent', required: true, status: 'ok', detail: 'Credentials found' }
      : { id: 'claude-auth', label: 'Claude login', group: 'agent', required: true, status: 'warn', detail: 'No saved login found — runs will fail with "Not logged in"', help: HELP.claudeAuth };
    return [cli, auth];
  })();

  const android = (async (): Promise<DoctorCheck[]> => {
    const out: DoctorCheck[] = [];
    out.push(ctx.androidHome
      ? (exists(join(ctx.androidHome, 'platform-tools'))
        ? { id: 'android-sdk', label: 'Android SDK', group: 'android', required: false, status: 'ok', detail: ctx.androidHome }
        : { id: 'android-sdk', label: 'Android SDK', group: 'android', required: false, status: 'warn', detail: `No platform-tools folder in ${ctx.androidHome}`, help: HELP.sdk })
      : { id: 'android-sdk', label: 'Android SDK', group: 'android', required: false, status: 'warn', detail: 'SDK location not set — relying on adb from PATH', help: HELP.sdk });
    const adb = await exec(ctx.adbBin, ['version']);
    out.push(adb.ok
      ? { id: 'adb', label: 'ADB (platform-tools)', group: 'android', required: true, status: 'ok', detail: ctx.adbBin, version: /version ([\d.]+)/.exec(adb.stdout)?.[1] }
      : { id: 'adb', label: 'ADB (platform-tools)', group: 'android', required: true, status: 'error', detail: 'adb not found', help: HELP.adb });
    if (adb.ok) {
      const dev = await exec(ctx.adbBin, ['devices']);
      const lines = dev.stdout.split('\n').slice(1).map((l) => l.trim()).filter(Boolean);
      const ready = lines.filter((l) => /\tdevice$/.test(l)).length;
      const unauthorized = lines.filter((l) => /unauthorized/.test(l)).length;
      out.push(ready > 0
        ? { id: 'device', label: 'Android device', group: 'android', required: false, status: 'ok', detail: `${ready} device${ready > 1 ? 's' : ''} ready` }
        : { id: 'device', label: 'Android device', group: 'android', required: false, status: 'warn', detail: unauthorized ? 'Device connected but unauthorized — accept the USB debugging prompt on the phone' : 'No device connected', help: HELP.device });
    }
    const avds = await exec(ctx.emulatorBin, ['-list-avds']);
    const avdCount = avds.stdout.split('\n').filter((l) => l.trim()).length;
    out.push(avds.ok
      ? { id: 'emulator', label: 'Android emulator', group: 'optional', required: false, status: avdCount ? 'ok' : 'warn', detail: avdCount ? `${avdCount} virtual device${avdCount > 1 ? 's' : ''}` : 'Emulator installed but no AVDs — create one in Android Studio → Device Manager', ...(avdCount ? {} : { help: HELP.emulator }) }
      : { id: 'emulator', label: 'Android emulator', group: 'optional', required: false, status: 'warn', detail: 'emulator binary not found (optional if you use a physical phone)', help: HELP.emulator });
    const javaHome = await detectJavaHome(exec);
    const java = await exec(javaHome ? join(javaHome, 'bin', process.platform === 'win32' ? 'java.exe' : 'java') : 'java', ['-version']);
    out.push(java.ok
      ? { id: 'java', label: 'Java JDK', group: 'android', required: true, status: 'ok', detail: javaHome ?? 'java on PATH', version: /version "([^"]+)"/.exec(java.stderr + java.stdout)?.[1] }
      : { id: 'java', label: 'Java JDK', group: 'android', required: true, status: 'error', detail: 'java not found', help: HELP.java });
    return out;
  })();

  const runtime = (async (): Promise<DoctorCheck[]> => {
    const appiumMain = join(ctx.runtimeDir, 'node_modules', 'appium', 'index.js');
    const driver = join(ctx.runtimeDir, 'node_modules', 'appium-uiautomator2-driver', 'package.json');
    const appiumOk = exists(appiumMain) && exists(driver);
    const out: DoctorCheck[] = [appiumOk
      ? { id: 'appium', label: 'Appium + UiAutomator2', group: 'android', required: true, status: 'ok', detail: 'Bundled with MobPilot' }
      : { id: 'appium', label: 'Appium + UiAutomator2', group: 'android', required: true, status: 'error', detail: `Bundled runtime missing at ${ctx.runtimeDir}`, help: 'The test runtime that ships with MobPilot is missing. Reinstall MobPilot from the latest installer (Windows: `MobPilot-Setup.exe`, Linux: the `.AppImage`/`.deb`). In a developer checkout run `npm run runtime:install` in `apps/desktop`.' }];
    const pwCli = join(ctx.runtimeDir, 'node_modules', '@playwright', 'test', 'cli.js');
    const browsers = hasChromium(playwrightBrowsersDir(home));
    out.push(!exists(pwCli)
      ? { id: 'playwright', label: 'Playwright Chromium', group: 'web', required: true, status: 'error', detail: 'Playwright runtime missing', help: 'Reinstall MobPilot from the latest installer — the bundled Playwright runtime is missing.' }
      : browsers
        ? { id: 'playwright', label: 'Playwright Chromium', group: 'web', required: true, status: 'ok', detail: playwrightBrowsersDir(home) }
        : { id: 'playwright', label: 'Playwright Chromium', group: 'web', required: true, status: 'error', detail: 'Chromium is not downloaded yet', fix: { label: 'Install Chromium' }, help: HELP.playwright });
    out.push(...(await driverChecks(ctx, exec, exists)));
    return out;
  })();

  const optional = (async (): Promise<DoctorCheck[]> => {
    const s = await exec('scrcpy', ['--version']);
    return [s.ok
      ? { id: 'scrcpy', label: 'scrcpy (external mirror)', group: 'optional', required: false, status: 'ok', detail: 'Installed', version: /scrcpy ([\d.]+)/.exec(s.stdout)?.[1] }
      : { id: 'scrcpy', label: 'scrcpy (external mirror)', group: 'optional', required: false, status: 'warn', detail: 'Not installed (optional)', help: HELP.scrcpy }];
  })();

  const iphone = (async (): Promise<DoctorCheck[]> => (ctx.goIosBin ? iosChecks(ctx.goIosBin, exec, ctx.wdaBundleId) : []))();

  return (await Promise.all([claude, android, iphone, runtime, optional])).flat();
}

/** agent-browser's native binary in the runtime folder, or null when this platform has none. */
function agentBrowserBin(runtimeDir: string): string | null {
  const a = process.arch === 'arm64' ? 'arm64' : process.arch === 'x64' ? 'x64' : null;
  if (!a) return null;
  const dir = join(runtimeDir, 'node_modules', '@agent-browser');
  if (process.platform === 'win32') return a === 'x64' ? join(dir, 'cli-win32-x64-msvc', 'bin', 'agent-browser.exe') : null;
  if (process.platform === 'darwin') return join(dir, `cli-darwin-${a}`, 'bin', 'agent-browser');
  if (process.platform === 'linux') return join(dir, `cli-linux-${a}-gnu`, 'bin', 'agent-browser');
  return null;
}

/**
 * The default drivers: agent-device for Android phones, agent-browser for web pages. Neither is required: without
 * them MobPilot drives phones with adb and pages with Playwright, so these warn and never block.
 */
export async function driverChecks(ctx: DoctorContext, exec: Exec, exists: (p: string) => boolean): Promise<DoctorCheck[]> {
  const out: DoctorCheck[] = [];
  const script = join(ctx.runtimeDir, 'node_modules', 'agent-device', 'bin', 'agent-device.mjs');
  if (!exists(script)) {
    out.push({ id: 'agent-device', label: 'agent-device (phone driver)', group: 'android', required: false, status: 'warn', detail: 'Not installed: Android phones use adb directly', help: HELP.agentDevice });
  } else {
    const v = await exec(ctx.nodeBin, [script, '--version'], { env: { ...process.env, ...ctx.nodeEnv } });
    const version = /\d+\.\d+\.\d+/.exec(v.stdout)?.[0];
    out.push(v.ok && version
      ? { id: 'agent-device', label: 'agent-device (phone driver)', group: 'android', required: false, status: 'ok', detail: 'Drives Android phones; adb is the fallback', version }
      : { id: 'agent-device', label: 'agent-device (phone driver)', group: 'android', required: false, status: 'warn', detail: `Cannot run here: Android phones use adb directly${first(v.stderr) ? ` (${first(v.stderr).slice(0, 160)})` : ''}`, help: HELP.agentDevice });
  }
  const bin = agentBrowserBin(ctx.runtimeDir);
  if (!bin || !exists(bin)) {
    out.push({ id: 'agent-browser', label: 'agent-browser (web driver)', group: 'web', required: false, status: 'warn', detail: bin ? 'Not installed: web pages use Playwright' : 'Not available for this computer: web pages use Playwright', help: HELP.agentBrowser });
  } else {
    const v = await exec(bin, ['--version']);
    const version = /\d+\.\d+\.\d+/.exec(v.stdout)?.[0];
    out.push(v.ok && version
      ? { id: 'agent-browser', label: 'agent-browser (web driver)', group: 'web', required: false, status: 'ok', detail: 'Drives web pages; Playwright is the fallback', version }
      : { id: 'agent-browser', label: 'agent-browser (web driver)', group: 'web', required: false, status: 'warn', detail: `Cannot run here: web pages use Playwright${first(v.stderr) ? ` (${first(v.stderr).slice(0, 160)})` : ''}`, help: HELP.agentBrowser });
  }
  return out;
}

const DEFAULT_WDA = 'com.facebook.WebDriverAgentRunner.xctrunner';

/** go-ios prints JSON on stdout; the last JSON line is the answer. */
function lastJson(out: string): unknown {
  const lines = out.trim().split(/\r?\n/).reverse();
  for (const l of lines) { try { return JSON.parse(l); } catch { /* keep looking */ } }
  return undefined;
}

/**
 * iPhone set-up, in the order a person fixes it: go-ios, Apple's USB service, a trusted iPhone,
 * WebDriverAgent on it. None are required: Android-only set-ups stay green.
 */
export async function iosChecks(bin: string, exec: Exec, wdaBundleId?: string): Promise<DoctorCheck[]> {
  const g = 'ios' as const;
  const v = await exec(bin, ['version']);
  if (!v.ok) return [{ id: 'go-ios', label: 'go-ios', group: g, required: false, status: 'warn', detail: 'Not found: needed only to test on iPhones', help: HELP.goIos }];
  const version = (lastJson(v.stdout) as { version?: string } | undefined)?.version;
  const out: DoctorCheck[] = [{ id: 'go-ios', label: 'go-ios', group: g, required: false, status: 'ok', detail: bin, version }];

  const list = await exec(bin, ['list'], { timeoutMs: 15_000 });
  if (/27015|usbmux/i.test(list.stderr)) {
    out.push({ id: 'apple-usb', label: "Apple's USB service", group: g, required: false, status: 'warn', detail: 'Not running: Windows cannot see an iPhone yet', help: HELP.appleUsb });
    return out;
  }
  out.push({ id: 'apple-usb', label: "Apple's USB service", group: g, required: false, status: 'ok', detail: 'Running' });
  const ids = ((lastJson(list.stdout) as { deviceList?: unknown[] } | undefined)?.deviceList ?? [])
    .map((d) => (typeof d === 'string' ? d : String((d as Record<string, unknown>)['Udid'] ?? '')))
    .filter((d) => /^[0-9A-Fa-f-]{25,40}$/.test(d));
  if (!ids.length) {
    out.push({ id: 'iphone', label: 'iPhone', group: g, required: false, status: 'warn', detail: 'No iPhone connected', help: HELP.iphone });
    return out;
  }
  const udid = ids[0]!;
  const info = await exec(bin, ['info', `--udid=${udid}`], { timeoutMs: 15_000 });
  if (!info.ok || !info.stdout.trim()) {
    out.push({ id: 'iphone', label: 'iPhone', group: g, required: false, status: 'warn', detail: 'Connected but not trusted: unlock it and tap Trust', help: HELP.iphone });
    return out;
  }
  const o = (lastJson(info.stdout) ?? {}) as Record<string, unknown>;
  const ver = String(o['ProductVersion'] ?? '');
  out.push({ id: 'iphone', label: 'iPhone', group: g, required: false, status: 'ok', detail: `${ids.length} connected${ver ? ` · iOS ${ver}` : ''}` });

  const bundle = wdaBundleId?.trim() || DEFAULT_WDA;
  const apps = await exec(bin, ['apps', `--udid=${udid}`], { timeoutMs: 30_000 });
  const installed = apps.ok && apps.stdout.includes(bundle);
  out.push(installed
    ? { id: 'wda', label: 'WebDriverAgent', group: g, required: false, status: 'ok', detail: `Installed (${bundle})` }
    : { id: 'wda', label: 'WebDriverAgent', group: g, required: false, status: 'warn', detail: `Not installed on the iPhone (${bundle})`, help: HELP.wda });
  return out;
}

export interface FixHandle {
  done: Promise<{ ok: boolean; output: string }>;
}

/** Runs an automatic fix. Only checks that advertise `fix` are supported. */
export function runFix(id: string, ctx: DoctorContext, onOutput?: (s: string) => void): FixHandle {
  if (id !== 'playwright') {
    return { done: Promise.resolve({ ok: false, output: `No automatic fix for "${id}"` }) };
  }
  const cli = join(ctx.runtimeDir, 'node_modules', '@playwright', 'test', 'cli.js');
  const child = spawn(ctx.nodeBin, [cli, 'install', 'chromium'], {
    env: { ...process.env, ...ctx.nodeEnv },
    cwd: dirname(cli),
    windowsHide: true,
  });
  let output = '';
  const push = (d: Buffer): void => { const s = d.toString(); output += s; onOutput?.(s); };
  child.stdout.on('data', push);
  child.stderr.on('data', push);
  return {
    done: new Promise((resolve) => {
      child.on('error', (e) => resolve({ ok: false, output: output + e.message }));
      child.on('close', (code) => resolve({ ok: code === 0, output: output.slice(-8000) }));
    }),
  };
}
