import { join, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { claudeStatus, driverChecks, findCodexBin, runChecks, type Exec } from './index';

// Paths are built with the platform's separator, like the code under test does.
const javaBin = join('/jdk', 'bin', process.platform === 'win32' ? 'java.exe' : 'java');

const fakeExec = (routes: Record<string, { ok: boolean; stdout?: string; stderr?: string }>): Exec =>
  async (cmd, args) => {
    const r = routes[`${cmd} ${args.join(' ')}`] ?? routes[cmd] ?? { ok: false };
    return { ok: r.ok, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
  };

const base = {
  claudeBin: 'claude', adbBin: 'adb', emulatorBin: 'emulator', nodeBin: 'node', nodeEnv: {},
  runtimeDir: '/rt', home: '/home/u',
};

describe('doctor', () => {
  delete process.env['JAVA_HOME'];
  it('reports a healthy machine', async () => {
    const checks = await runChecks({
      ...base,
      androidHome: '/sdk',
      fileExists: () => true,
      exec: fakeExec({
        'claude --version': { ok: true, stdout: '2.1.0 (Claude Code)' },
        'adb version': { ok: true, stdout: 'Android Debug Bridge version 1.0.41' },
        'adb devices': { ok: true, stdout: 'List of devices attached\nemulator-5554\tdevice\n' },
        'emulator -list-avds': { ok: true, stdout: 'Pixel_8\n' },
        java: { ok: true, stderr: 'openjdk version "21.0.1"\n    java.home = /jdk\n' },
        [`${javaBin} -version`]: { ok: true, stderr: 'openjdk version "21.0.1"' },
        'scrcpy --version': { ok: true, stdout: 'scrcpy 2.4' },
      }),
    });
    const byId = Object.fromEntries(checks.map((c) => [c.id, c]));
    expect(byId['claude']!.status).toBe('ok');
    expect(byId['claude']!.version).toBe('2.1.0 (Claude Code)');
    expect(byId['adb']!.version).toBe('1.0.41');
    expect(byId['device']!.detail).toBe('1 device ready');
    expect(byId['java']!.version).toBe('21.0.1');
    expect(byId['appium']!.status).toBe('ok');
  });

  it('flags missing required tools with help', async () => {
    const checks = await runChecks({ ...base, fileExists: () => false, exec: fakeExec({}) });
    const byId = Object.fromEntries(checks.map((c) => [c.id, c]));
    expect(byId['claude']!.status).toBe('error');
    expect(byId['claude']!.help).toContain('claude-code');
    expect(byId['claude-auth']!.status).toBe('warn');
    expect(byId['adb']!.status).toBe('error');
    expect(byId['device']).toBeUndefined();
    expect(byId['appium']!.status).toBe('error');
    expect(byId['scrcpy']!.required).toBe(false);
  });

  it('detects an unauthorized device', async () => {
    const checks = await runChecks({
      ...base, fileExists: () => true,
      exec: fakeExec({
        'adb version': { ok: true, stdout: 'version 1.0.41' },
        'adb devices': { ok: true, stdout: 'List of devices attached\nABC\tunauthorized\n' },
      }),
    });
    expect(checks.find((c) => c.id === 'device')!.detail).toContain('unauthorized');
  });
});

describe('auto-detection', () => {
  it('reads ANDROID_HOME from shell profiles, expanding ~ and $HOME', async () => {
    const { sdkFromShellProfiles } = await import('./index');
    const files: Record<string, string> = {
      [join('/h', '.bashrc')]: '# sdk\nexport ANDROID_HOME="$HOME/WMT/Software/Android/Sdk"\nexport PATH=$PATH:$ANDROID_HOME/platform-tools\n',
    };
    expect(sdkFromShellProfiles('/h', (p) => files[p])).toBe('/h/WMT/Software/Android/Sdk');
    expect(sdkFromShellProfiles('/h', (p) => (p === join('/h', '.zshrc') ? 'ANDROID_SDK_ROOT=~/sdk' : undefined))).toBe('/h/sdk');
    expect(sdkFromShellProfiles('/h', () => undefined)).toBeUndefined();
  });

  it('finds the Claude CLI in the native installer location', async () => {
    const { findClaudeBin } = await import('./index');
    if (process.platform === 'win32') return;
    expect(findClaudeBin('/h', (p) => p === '/h/.local/bin/claude')).toBe('/h/.local/bin/claude');
    expect(findClaudeBin('/h', () => false)).toBeUndefined();
  });

  it('gives OS-specific install help with download links', async () => {
    const { helpFor } = await import('./index');
    expect(helpFor('win32').adb).toContain('platform-tools-latest-windows.zip');
    expect(helpFor('win32').claude).toContain('install.ps1');
    expect(helpFor('linux').adb).toContain('platform-tools-latest-linux.zip');
    expect(helpFor('linux').java).toContain('openjdk-17-jdk');
  });
});

describe('driver checks', () => {
  const script = join('/rt', 'node_modules', 'agent-device', 'bin', 'agent-device.mjs');
  const abDir = join('/rt', 'node_modules', '@agent-browser');
  const browserBin = process.platform === 'win32' ? join(abDir, 'cli-win32-x64-msvc', 'bin', 'agent-browser.exe')
    : join(abDir, `cli-${process.platform}-${process.arch}${process.platform === 'linux' ? '-gnu' : ''}`, 'bin', 'agent-browser');

  it('shows both drivers with their versions when they run', async () => {
    const checks = await driverChecks({ ...base }, fakeExec({
      [`node ${script} --version`]: { ok: true, stdout: '0.21.47\n' },
      [`${browserBin} --version`]: { ok: true, stdout: 'agent-browser 0.45.0\n' },
    }), () => true);
    expect(checks.map((c) => [c.id, c.status, c.version])).toEqual([['agent-device', 'ok', '0.21.47'], ['agent-browser', 'ok', '0.45.0']]);
    expect(checks.every((c) => !c.required)).toBe(true);
  });

  it('warns, never blocks, and names the fallback when a driver is missing or cannot run', async () => {
    const missing = await driverChecks({ ...base }, fakeExec({}), () => false);
    expect(missing.map((c) => [c.id, c.status])).toEqual([['agent-device', 'warn'], ['agent-browser', 'warn']]);
    expect(missing[0]!.detail).toMatch(/adb/);
    expect(missing[1]!.detail).toMatch(/Playwright/);
    expect(missing[0]!.help).toMatch(/Settings → Drivers/);
    const broken = await driverChecks({ ...base }, fakeExec({ [`node ${script} --version`]: { ok: false, stderr: 'Node.js 22.12 or newer is required' } }), () => true);
    expect(broken[0]!.detail).toBe('Cannot run here: Android phones use adb directly (Node.js 22.12 or newer is required)');
  });
});

describe('finding Codex', () => {
  /** A made-up disk: these files, with the time each last changed; folders are listed from them. */
  const disk = (files: Record<string, number>) => ({
    exists: (p: string) => p in files,
    mtime: (p: string) => files[p] ?? 0,
    list: (dir: string) => [...new Set(Object.keys(files).filter((p) => p.startsWith(dir + sep)).map((p) => p.slice(dir.length + 1).split(sep)[0]!))],
  });
  const home = join('/h');
  const npm = join(home, 'AppData', 'Roaming', 'npm');
  const pkg = join(npm, 'node_modules', '@openai', 'codex');
  const appCopy = join(home, 'AppData', 'Local', 'OpenAI', 'Codex', 'bin', '79f2a96ec42073e9', 'codex.exe');
  const vscodeCopy = join(home, '.vscode', 'extensions', 'openai.chatgpt-26.1209.21055-win32-x64', 'bin', 'windows-x86_64', 'codex.exe');
  const find = (files: Record<string, number>, env: NodeJS.ProcessEnv = {}, platform: NodeJS.Platform = 'win32') =>
    findCodexBin(home, disk(files), env, platform);

  it("prefers npm's own codex.exe to its launcher, and an installed CLI to the apps' copies", () => {
    const native = join(pkg, 'vendor', 'x86_64-pc-windows-msvc', 'codex', 'codex.exe');
    const all = { [native]: 1, [join(npm, 'codex.cmd')]: 1, [join('/tools', 'codex.exe')]: 1, [appCopy]: 9, [vscodeCopy]: 9 };
    expect(find(all, { PATH: join('/tools') })).toBe(native);
    // Newer npm releases keep the binary in a package of its own, inside @openai/codex.
    const nested = join(pkg, 'node_modules', '@openai', 'codex-win32-x64', 'vendor', 'x86_64-pc-windows-msvc', 'codex', 'codex.exe');
    expect(find({ [nested]: 1, [join(npm, 'codex.cmd')]: 1 })).toBe(nested);
    expect(find({ [join(npm, 'codex.cmd')]: 1, [appCopy]: 9 })).toBe(join(npm, 'codex.cmd'));
    expect(find({ [join('/tools', 'codex.exe')]: 1, [appCopy]: 9 }, { Path: `${join('/nothing')};${join('/tools')}` })).toBe(join('/tools', 'codex.exe'));
  });

  it("takes the newest of the Codex app's and the editor extensions' copies, which move with every update", () => {
    expect(find({ [appCopy]: 100, [vscodeCopy]: 200 })).toBe(vscodeCopy);
    expect(find({ [appCopy]: 300, [vscodeCopy]: 200 })).toBe(appCopy);
    const cursorCopy = join(home, '.cursor', 'extensions', 'openai.chatgpt-26.1300.1-win32-x64', 'bin', 'windows-x86_64', 'codex.exe');
    expect(find({ [vscodeCopy]: 200, [cursorCopy]: 400 })).toBe(cursorCopy);
    // Only OpenAI's own extension.
    expect(find({ [join(home, '.vscode', 'extensions', 'someone.codex-helper-1.0.0', 'bin', 'win', 'codex.exe')]: 1 })).toBeUndefined();
    expect(find({})).toBeUndefined();
  });

  it('looks in the usual places on macOS and Linux, and never in the Windows app folder', () => {
    const native = join(home, '.npm-global', 'lib', 'node_modules', '@openai', 'codex', 'vendor', 'aarch64-apple-darwin', 'codex', 'codex');
    expect(find({ [native]: 1 }, {}, 'darwin')).toBe(native);
    expect(find({ [join('/opt', 'bin', 'codex')]: 1 }, { PATH: `${join('/usr', 'bin')}:${join('/opt', 'bin')}` }, 'linux')).toBe(join('/opt', 'bin', 'codex'));
    expect(find({ '/opt/homebrew/bin/codex': 1 }, {}, 'darwin')).toBe('/opt/homebrew/bin/codex');
    expect(find({ [join(home, 'AppData', 'Local', 'OpenAI', 'Codex', 'bin', 'x', 'codex')]: 1 }, {}, 'linux')).toBeUndefined();
  });
});

describe("Claude Code's status", () => {
  const ok = (stdout: string): Exec => async () => ({ ok: true, stdout, stderr: '' });
  const signedIn = Boolean(process.env['ANTHROPIC_API_KEY'] || process.env['CLAUDE_CODE_OAUTH_TOKEN']);

  it('is ready when it runs and someone is signed in, with its version', async () => {
    expect(await claudeStatus('claude', { exec: ok('2.1.335 (Claude Code)\n'), home: '/h', exists: () => true }))
      .toEqual({ ready: true, detail: 'Ready', version: '2.1.335', path: 'claude' });
  });

  it('says what is missing: the program, or the sign-in', async () => {
    const missing: Exec = async () => ({ ok: false, stdout: '', stderr: 'not found' });
    expect(await claudeStatus('D:/nope/claude.exe', { exec: missing, exists: () => true }))
      .toEqual({ ready: false, detail: 'Not found. Install Claude Code, or set its path below.', path: 'D:/nope/claude.exe' });
    if (signedIn) return;
    expect(await claudeStatus('claude', { exec: ok('2.1.335 (Claude Code)'), home: '/h', exists: () => false }))
      .toEqual({ ready: false, detail: 'Not signed in. Open a terminal, run claude and sign in.', version: '2.1.335', path: 'claude' });
  });
});
