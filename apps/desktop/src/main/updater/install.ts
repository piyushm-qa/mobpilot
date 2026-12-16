import { spawn } from 'node:child_process';
import { win32 } from 'node:path';
import type { InstallerKind } from './release';

/** The Debian package and folder the .deb installs (scripts/pack-deb.mjs). */
export const DEB_PACKAGE = 'mobpilot-desktop';
export const DEB_DIR = '/opt/MobPilot';

export interface InstallInfo {
  /** The installer this copy can run to update itself; null when it can't (portable, AppImage, development). */
  kind: InstallerKind | null;
}

export interface DetectInput {
  platform: string;
  execPath: string;
  env: Record<string, string | undefined>;
  exists: (path: string) => boolean;
  packaged: boolean;
}

/** How this copy was installed, so the right installer runs; a copy that can't update itself gets the download page. */
export function detectInstall(i: DetectInput): InstallInfo {
  if (!i.packaged) return { kind: null };
  if (i.platform === 'win32') {
    if (i.env['PORTABLE_EXECUTABLE_FILE']) return { kind: null };
    // electron-builder's NSIS installer leaves its uninstaller next to the app.
    return { kind: i.exists(win32.join(win32.dirname(i.execPath), 'Uninstall MobPilot.exe')) ? 'nsis' : null };
  }
  if (i.platform === 'linux') {
    if (i.env['APPIMAGE']) return { kind: null };
    const fromDeb = i.execPath.startsWith(`${DEB_DIR}/`) && i.exists(`/var/lib/dpkg/info/${DEB_PACKAGE}.list`);
    return { kind: fromDeb ? 'deb' : null };
  }
  return { kind: null };
}

const inside = (dir: string, parent: string | undefined): boolean => {
  if (!parent) return false;
  const r = win32.relative(parent.toLowerCase(), dir.toLowerCase());
  return r !== '' && !r.startsWith('..') && !win32.isAbsolute(r);
};

/**
 * The NSIS installer's flags for an update: silent, as an update (keeps the app's data), start MobPilot
 * again afterwards, and the same "for me / for everyone" choice as the copy installed now, so it installs
 * over it instead of beside it. electron-builder's installer reads the folder from its registry entry.
 */
export function windowsInstallerArgs(execPath: string, env: Record<string, string | undefined>): string[] {
  const dir = win32.dirname(execPath);
  const forEveryone = [env['ProgramFiles'], env['ProgramFiles(x86)'], env['ProgramW6432']].some((p) => inside(dir, p));
  return ['--updated', '/S', '--force-run', forEveryone ? '/allusers' : '/currentuser'];
}

/** Starts the installer on its own, so it keeps running after MobPilot quits. */
export function startWindowsInstaller(file: string, args: string[]): void {
  const child = spawn(file, args, { detached: true, stdio: 'ignore', windowsHide: false });
  child.unref();
}

/** The command a person types when MobPilot can't install by itself. */
export const aptCommand = (deb: string): string => `sudo apt install '${deb.replace(/'/g, `'\\''`)}'`;

export type LinuxResult = { kind: 'done' } | { kind: 'refused' } | { kind: 'no_pkexec' } | { kind: 'failed'; message: string };

/**
 * Asks for the admin password with pkexec and runs the fixed update script shipped in the .deb
 * (build/linux/mobpilot-update.sh, owned by root). The script copies the file where only root can
 * write, checks its SHA-512 again, and installs it with apt.
 */
export function runPkexec(script: string, deb: string, sha512: string, exists: (p: string) => boolean,
  spawnImpl: typeof spawn = spawn): Promise<LinuxResult> {
  const pkexec = ['/usr/bin/pkexec', '/bin/pkexec'].find(exists);
  if (!pkexec || !exists(script)) return Promise.resolve({ kind: 'no_pkexec' });
  return new Promise((resolve) => {
    let err = '';
    const child = spawnImpl(pkexec, [script, deb, sha512], { stdio: ['ignore', 'ignore', 'pipe'] });
    child.stderr?.on('data', (d: Buffer) => { err = (err + d.toString()).slice(-2000); });
    child.on('error', () => resolve({ kind: 'no_pkexec' }));
    child.on('close', (code) => {
      // pkexec: 126 = the person closed the prompt, 127 = not authorised or no agent to ask.
      if (code === 0) resolve({ kind: 'done' });
      else if (code === 126 || code === 127) resolve({ kind: 'refused' });
      else resolve({ kind: 'failed', message: lastLine(err) ?? `The installer stopped (code ${code}).` });
    });
  });
}

const lastLine = (s: string): string | undefined => s.trim().split(/\r?\n/).filter(Boolean).pop()?.slice(0, 300);
