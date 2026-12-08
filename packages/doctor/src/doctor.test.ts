import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { driverChecks, runChecks, type Exec } from './index';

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
