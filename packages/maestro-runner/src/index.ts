/**
 * MobPilot Maestro Runner
 *
 * Spawns the Maestro CLI (https://maestro.mobile.dev) to drive a connected
 * Android/iOS device. The agent writes a Maestro YAML flow; we save it to
 * a temp file and shell out to `maestro test <file>`.
 *
 * No Maestro install detection here — the Settings page handles that via
 * `detectMaestro()` exposed below.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { writeFile, mkdtemp, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Resolve the Maestro CLI to an absolute path.
 *
 * The official installer puts it in ~/.maestro/bin, which the Electron GUI
 * process's PATH usually omits — and on Windows it ships as `maestro.bat`,
 * which spawn() can't find by bare name without a shell. So probe the known
 * location first and fall back to the bare name (works from a terminal).
 */
export function resolveMaestroBin(): string {
  const fromEnv = process.env['MOBPILOT_MAESTRO_BIN'];
  if (fromEnv) return fromEnv;
  const binDir = join(homedir(), '.maestro', 'bin');
  const candidates = process.platform === 'win32'
    ? [join(binDir, 'maestro.bat'), join(binDir, 'maestro.cmd')]
    : [join(binDir, 'maestro'), '/usr/local/bin/maestro', '/opt/homebrew/bin/maestro'];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return 'maestro';
}

/** Spawn Maestro with shell:false; .bat/.cmd go through cmd.exe /c (same strategy as spawnClaude). */
function spawnMaestro(maestroBin: string, args: string[]): ChildProcessWithoutNullStreams {
  const needsCmdShell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(maestroBin);
  const [cmd, cmdArgs] = needsCmdShell
    ? [process.env['COMSPEC'] ?? 'cmd.exe', ['/c', maestroBin, ...args]]
    : [maestroBin, args];
  return spawn(cmd, cmdArgs, { stdio: ['pipe', 'pipe', 'pipe'], shell: false });
}

export interface MaestroRunResult {
  passed: boolean;
  output: string;
  durationMs: number;
}

export interface MaestroDetection {
  installed: boolean;
  version?: string;
  binPath?: string;
  hint?: string;
}

/**
 * Check whether `maestro` is on PATH and capture its version.
 * Used by GET /api/v1/runners/status so Settings can prompt the user to
 * install if missing.
 */
export async function detectMaestro(maestroBin = resolveMaestroBin()): Promise<MaestroDetection> {
  return new Promise((resolve) => {
    const child = spawnMaestro(maestroBin, ['--version']);
    child.stdin.end();
    let out = '';
    child.stdout.on('data', (d: Buffer) => { out += d.toString(); });
    child.stderr.on('data', (d: Buffer) => { out += d.toString(); });
    child.once('error', () => {
      resolve({
        installed: false,
        hint: 'Install Maestro: curl -Ls "https://get.maestro.mobile.dev" | bash',
      });
    });
    child.once('exit', (code) => {
      if (code === 0) {
        const m = out.match(/(\d+\.\d+\.\d+)/);
        resolve({
          installed: true,
          version: m?.[1],
          binPath: maestroBin,
        });
      } else {
        resolve({
          installed: false,
          hint: `Maestro returned exit code ${code}. Reinstall with: curl -Ls "https://get.maestro.mobile.dev" | bash`,
        });
      }
    });
  });
}

/**
 * Run a Maestro YAML flow against a device.
 * The yaml content can be the whole flow file — we save it to /tmp and invoke
 * `maestro --device <id> test <file>`.
 */
export async function runMaestroFlow(
  yaml: string,
  deviceId: string | undefined,
  maestroBin = resolveMaestroBin(),
): Promise<MaestroRunResult> {
  const dir = await mkdtemp(join(tmpdir(), 'mobpilot-maestro-'));
  const flowPath = join(dir, 'flow.yaml');
  await writeFile(flowPath, yaml, 'utf8');

  const start = Date.now();
  const args: string[] = [];
  if (deviceId) args.push('--device', deviceId);
  args.push('test', flowPath);

  return new Promise((resolve) => {
    const child = spawnMaestro(maestroBin, args);
    child.stdin.end();
    let out = '';
    child.stdout.on('data', (d: Buffer) => { out += d.toString(); });
    child.stderr.on('data', (d: Buffer) => { out += d.toString(); });
    child.once('error', (err) => {
      void rm(dir, { recursive: true, force: true });
      resolve({
        passed: false,
        output: `Failed to spawn maestro: ${err.message}\n` +
                `Install with: curl -Ls "https://get.maestro.mobile.dev" | bash`,
        durationMs: Date.now() - start,
      });
    });
    child.once('exit', (code) => {
      void rm(dir, { recursive: true, force: true });
      resolve({
        passed: code === 0,
        output: out.slice(0, 50_000), // cap to keep SSE frames sane
        durationMs: Date.now() - start,
      });
    });
  });
}
