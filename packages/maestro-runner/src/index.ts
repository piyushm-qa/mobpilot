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
import { spawn } from 'node:child_process';
import { writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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
export async function detectMaestro(maestroBin = 'maestro'): Promise<MaestroDetection> {
  return new Promise((resolve) => {
    const child = spawn(maestroBin, ['--version'], { stdio: ['ignore', 'pipe', 'pipe'] });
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
  maestroBin = 'maestro',
): Promise<MaestroRunResult> {
  const dir = await mkdtemp(join(tmpdir(), 'mobpilot-maestro-'));
  const flowPath = join(dir, 'flow.yaml');
  await writeFile(flowPath, yaml, 'utf8');

  const start = Date.now();
  const args: string[] = [];
  if (deviceId) args.push('--device', deviceId);
  args.push('test', flowPath);

  return new Promise((resolve) => {
    const child = spawn(maestroBin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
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
