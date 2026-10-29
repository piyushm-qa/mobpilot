import type { FastifyInstance } from 'fastify';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Spawns scrcpy as a detached external window per device so the user sees a
 * true real-time mirror with no frame drops. We track the PID per deviceId so
 * a DELETE can kill it without leaking processes.
 *
 * scrcpy is intentionally external rather than embedded because:
 *   - true scrcpy latency requires direct H.264 decode in its own window
 *   - embedding via X11 reparenting is fragile across desktop environments
 *   - the polling `<img>` mirror in the Studio is kept as a fallback when
 *     scrcpy isn't installed
 */

const running = new Map<string, ChildProcess>();

/**
 * Resolve scrcpy to an absolute path. On Windows, winget installs it behind a
 * link in %LOCALAPPDATA%\Microsoft\WinGet\Links, which a GUI process started
 * before the PATH change (or from Explorer) may not have on its PATH.
 */
function resolveScrcpyBin(): string {
  const fromEnv = process.env['MOBPILOT_SCRCPY_BIN'];
  if (fromEnv) return fromEnv;
  if (process.platform === 'win32') {
    const winget = join(process.env['LOCALAPPDATA'] ?? '', 'Microsoft', 'WinGet');
    const wingetLink = join(winget, 'Links', 'scrcpy.exe');
    if (existsSync(wingetLink)) return wingetLink;
    // Without symlink privilege winget skips the link and only adds the
    // package dir (Packages\Genymobile.scrcpy_*\scrcpy-win64-vX\) to PATH.
    try {
      const pkgs = join(winget, 'Packages');
      for (const pkg of readdirSync(pkgs).filter((d) => d.startsWith('Genymobile.scrcpy_'))) {
        for (const sub of readdirSync(join(pkgs, pkg))) {
          const exe = join(pkgs, pkg, sub, 'scrcpy.exe');
          if (existsSync(exe)) return exe;
        }
      }
    } catch {
      // no winget packages dir — fall through to PATH
    }
  }
  return 'scrcpy';
}

function spawnScrcpy(deviceId: string, title: string): ChildProcess {
  // --no-audio: skip audio forwarding (faster startup, fewer perms needed)
  // --always-on-top: keep mirror visible alongside MobPilot
  // --window-title: identifiable in window managers
  const child = spawn(
    resolveScrcpyBin(),
    [
      '-s', deviceId,
      '--no-audio',
      '--always-on-top',
      '--window-title', title,
    ],
    {
      // detached:true gives the child its own process group; process.kill(-pid)
      // sends the signal to the whole group when we tear it down.
      detached: true,
      stdio: 'ignore',
    },
  );
  child.unref();
  return child;
}

export function registerMirrorRoutes(app: FastifyInstance): void {
  app.get('/api/v1/mirror/status', async () => {
    return {
      // Best-effort: we can't truly probe scrcpy installation from here without
      // a spawn-and-fail dance. We expose whether anyone is running.
      active: Array.from(running.keys()),
    };
  });

  app.post<{ Params: { id: string }; Body?: { title?: string } }>(
    '/api/v1/devices/:id/mirror',
    async (req, reply) => {
      const id = req.params.id;
      const existing = running.get(id);
      if (existing && existing.exitCode === null) {
        return { running: true, pid: existing.pid ?? null, alreadyRunning: true };
      }

      const title = (req.body?.title ?? `MobPilot · ${id}`).slice(0, 120);

      try {
        const child = spawnScrcpy(id, title);
        running.set(id, child);

        child.once('exit', () => {
          if (running.get(id) === child) running.delete(id);
        });

        // If scrcpy fails fast (e.g. binary missing), surface it.
        await new Promise<void>((resolve, reject) => {
          const failTimer = setTimeout(resolve, 600);
          child.once('error', (err) => {
            clearTimeout(failTimer);
            running.delete(id);
            reject(err);
          });
          child.once('exit', (code) => {
            clearTimeout(failTimer);
            if (code !== null && code !== 0) {
              running.delete(id);
              reject(new Error(`scrcpy exited with code ${code}`));
            } else {
              resolve();
            }
          });
        });

        return { running: true, pid: child.pid ?? null };
      } catch (e) {
        return reply.status(500).send({
          error: e instanceof Error ? e.message : 'failed to start scrcpy',
          hint: 'install scrcpy: `sudo snap install scrcpy` or see https://github.com/Genymobile/scrcpy',
        });
      }
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/v1/devices/:id/mirror',
    async (req) => {
      const id = req.params.id;
      const child = running.get(id);
      if (!child || child.exitCode !== null) {
        return { running: false };
      }
      try {
        // Detached scrcpy has its own process group; kill the whole group.
        process.kill(-(child.pid as number), 'SIGTERM');
      } catch {
        child.kill('SIGTERM');
      }
      running.delete(id);
      return { running: false, killed: true };
    },
  );
}
