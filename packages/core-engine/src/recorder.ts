import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AdbClient } from './adb/client';
import { sdkTool } from './sdk';
import { delay } from './util';

/** Android's screenrecord refuses anything longer. */
export const MAX_RECORD_SECONDS = 180;
const REMOTE = '/sdcard/mobpilot-recording.mp4';

interface Active { child: ChildProcess; startedAt: string; exited: Promise<void> }

/**
 * Device screen recording via `adb shell screenrecord`. The recording runs on the
 * device; stopping sends SIGINT so the MP4 is finalised, then pulls the file.
 */
export class ScreenRecorder {
  private readonly active = new Map<string, Active>();

  constructor(private readonly adb: AdbClient) {}

  state(id: string): { recording: boolean; startedAt?: string; maxSeconds: number } {
    const a = this.active.get(id);
    return { recording: !!a, startedAt: a?.startedAt, maxSeconds: MAX_RECORD_SECONDS };
  }

  async start(id: string): Promise<void> {
    if (this.active.has(id)) return;
    await this.adb.shell(id, ['rm', '-f', REMOTE]).catch(() => '');
    const child = spawn(sdkTool('adb'), ['-s', id, 'shell', 'screenrecord', '--bit-rate', '4000000', '--time-limit', String(MAX_RECORD_SECONDS), REMOTE], { stdio: 'ignore', windowsHide: true });
    const exited = new Promise<void>((r) => { child.once('exit', () => r()); child.once('error', () => r()); });
    this.active.set(id, { child, startedAt: new Date().toISOString(), exited });
    // Fail fast when screenrecord is unavailable (exits immediately).
    const quick = await Promise.race([exited.then(() => true), delay(700).then(() => false)]);
    if (quick) {
      this.active.delete(id);
      throw new Error('Screen recording could not start on this device (screenrecord unavailable or the screen is secure).');
    }
  }

  /** Stops and returns the MP4 bytes. Also works after the 3-minute auto-stop. */
  async stop(id: string): Promise<Buffer> {
    const a = this.active.get(id);
    if (!a) throw new Error('No recording in progress on this device');
    this.active.delete(id);
    await this.adb.shell(id, ['pkill', '-INT', 'screenrecord']).catch(() => '');
    await Promise.race([a.exited, delay(6000)]);
    if (a.child.exitCode === null) a.child.kill();
    await delay(400); // let the muxer flush the moov atom
    const dir = await mkdtemp(join(tmpdir(), 'mobpilot-rec-'));
    try {
      const local = join(dir, 'recording.mp4');
      await this.adb.run(['-s', id, 'pull', REMOTE, local]);
      await this.adb.shell(id, ['rm', '-f', REMOTE]).catch(() => '');
      const data = await readFile(local);
      if (data.length < 1024) throw new Error('The recording is empty — the screen may be protected (FLAG_SECURE) or nothing was captured.');
      return data;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  stopAll(): void {
    for (const [id, a] of this.active) { a.child.kill(); this.active.delete(id); }
  }
}
