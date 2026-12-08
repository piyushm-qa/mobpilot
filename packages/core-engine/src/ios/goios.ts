import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/**
 * go-ios (MIT, github.com/danielpaulus/go-ios): one static binary that talks to iPhones over USB on
 * Windows, Linux and macOS. It installs and launches apps, reads logs, starts WebDriverAgent and opens
 * the iOS 17+ tunnel. Results go to stdout as JSON; logs go to stderr as JSON lines.
 */

const exe = process.platform === 'win32' ? 'ios.exe' : 'ios';
let pathOverride: string | undefined;
let bundledDir: string | undefined;

/** Path to go-ios from the app settings; undefined = bundled copy, then PATH. */
export function setGoIosPath(path: string | undefined): void {
  pathOverride = path?.trim() || undefined;
}

/** Folder holding the copy of go-ios that ships with MobPilot (the desktop app sets it). */
export function setBundledGoIosDir(dir: string | undefined): void {
  bundledDir = dir;
}

/** The go-ios binary: settings, then MOBPILOT_GO_IOS, then the bundled copy, then `ios` on PATH. */
export function goIosPath(): string {
  if (pathOverride) return pathOverride;
  const env = process.env['MOBPILOT_GO_IOS'];
  if (env) return env;
  if (bundledDir) {
    const candidate = join(bundledDir, exe);
    if (existsSync(candidate)) return candidate;
  }
  return 'ios';
}

export class GoIosError extends Error {
  override readonly name = 'GoIosError';
  constructor(message: string, readonly args: string[], readonly code: number | string | null) {
    super(message);
  }
}

/**
 * Runs go-ios and resolves with stdout; rejects with GoIosError. `env` adds variables for this run only.
 * Arguments can hold a secret (the certificate password for `ui install`), so an error never repeats them.
 */
export type GoIosRunner = (args: string[], opts?: { timeoutMs?: number; env?: Record<string, string> }) => Promise<string>;

/** Starts a long-running go-ios command (WebDriverAgent, tunnel, device log). */
export type GoIosSpawner = (args: string[]) => ChildProcess;

/** The last error go-ios logged, in words. Its log lines are JSON: {"level":"ERROR","msg":"…","err":"…"}. */
export function goIosErrorText(stderr: string): string | undefined {
  let last: string | undefined;
  for (const line of stderr.split(/\r?\n/)) {
    const t = line.trim();
    if (!t.startsWith('{')) { if (t) last ??= t; continue; }
    try {
      const j = JSON.parse(t) as { level?: string; msg?: string; err?: string; error?: string };
      if (j.level === 'ERROR' || j.level === 'FATAL') last = [j.msg, j.err ?? j.error].filter(Boolean).join(': ');
    } catch { /* not JSON */ }
  }
  return last && friendly(last);
}

/** go-ios's raw errors for the common set-up problems, said plainly. */
export function friendly(raw: string): string {
  if (/127\.0\.0\.1:27015|usbmuxd/i.test(raw)) {
    return "Apple's USB service isn't running. Install the Apple Devices app from the Microsoft Store (or iTunes), then reconnect the iPhone.";
  }
  if (/could not connect to lockdown|pair(ing)? record|InvalidHostID|PasswordProtected/i.test(raw)) {
    return 'The iPhone has not trusted this computer. Unlock it, tap Trust on the pop-up, then try again.';
  }
  if (/developer ?mode/i.test(raw)) return 'Developer Mode is off on the iPhone. Turn it on in Settings → Privacy & Security → Developer Mode.';
  if (/no device|device not found|failed to get device/i.test(raw)) return 'The iPhone is not connected. Plug it in with a cable and unlock it.';
  return raw;
}

const MAX_BUFFER = 64 * 1024 * 1024;

export const execGoIos: GoIosRunner = (args, opts = {}) =>
  new Promise<string>((resolve, reject) => {
    const env = opts.env ? { ...process.env, ...opts.env } : undefined;
    execFile(goIosPath(), args, { encoding: 'utf8', maxBuffer: MAX_BUFFER, timeout: opts.timeoutMs ?? 60_000, windowsHide: true, env }, (err, stdout, stderr) => {
      if (err) {
        const code = (err as NodeJS.ErrnoException).code ?? null;
        // Never err.message: Node puts the whole command line in it (file paths and all), and the
        // caller only needs to know what went wrong.
        const message = code === 'ENOENT'
          ? 'go-ios is not installed. MobPilot needs it to talk to iPhones; see Settings → iPhone.'
          : (err as { killed?: boolean }).killed
            ? `go-ios ${args[0]} took too long and was stopped.`
            : goIosErrorText(stderr) ?? `go-ios ${args[0]} failed${typeof code === 'number' ? ` (exit code ${code})` : ''}.`;
        reject(new GoIosError(message, [args[0] ?? ''], code));
        return;
      }
      resolve(stdout);
    });
  });

export const spawnGoIos: GoIosSpawner = (args) =>
  spawn(goIosPath(), args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });

/** The JSON value go-ios printed. Some commands print one JSON document per line: the last one wins. */
export function parseGoIosJson<T>(stdout: string): T | undefined {
  const text = stdout.trim();
  if (!text) return undefined;
  try { return JSON.parse(text) as T; } catch { /* one per line */ }
  const lines = text.split(/\r?\n/).filter((l) => l.trim().startsWith('{') || l.trim().startsWith('['));
  for (let i = lines.length - 1; i >= 0; i--) {
    try { return JSON.parse(lines[i]!) as T; } catch { /* keep looking */ }
  }
  return undefined;
}
