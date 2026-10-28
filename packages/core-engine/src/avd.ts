import { execFile, spawn } from 'node:child_process';
import type { Avd } from '@mobpilot/shared';
import { sdkTool } from './sdk';

export function parseAvdList(stdout: string): Avd[] {
  return stdout
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .map((name) => ({ name }));
}

/** Lists installed AVDs via the `emulator` binary; resolves [] if unavailable. */
export function listAvds(): Promise<Avd[]> {
  return new Promise((resolve) => {
    execFile(sdkTool('emulator'), ['-list-avds'], (err, stdout) => {
      resolve(err ? [] : parseAvdList(stdout));
    });
  });
}

/** Launches an emulator detached so it outlives this process call. */
export function startEmulator(name: string): void {
  const child = spawn(sdkTool('emulator'), ['@' + name], {
    detached: true,
    stdio: 'ignore',
  });
  child.on('error', () => { /* reported by the doctor */ });
  child.unref();
}
