import { spawn } from 'node:child_process';
import { stat } from 'node:fs/promises';
import type { AdbClient } from './adb/client';
import { sdkTool } from './sdk';
import { delay } from './util';
import { assertSerial } from './validate';

/** Android's screenrecord refuses anything longer. */
export const MAX_RECORD_SECONDS = 180;
/** A 3-minute recording is about 90 MB: over Wi-Fi the copy takes far longer than any other adb command. */
const COPY_TIMEOUT_MS = 10 * 60_000;
const FOLDER = '/sdcard';
/** The one file earlier versions recorded into, left on the phone when they could not copy it. */
const OLD_FILE = `${FOLDER}/mobpilot-recording.mp4`;

/** The phone could not record its screen, or its video could not be copied. The message is for the user. */
export class RecorderError extends Error {
  /** `nothing`: there is no video on the phone to try again for. */
  constructor(message: string, readonly nothing = false) {
    super(message);
    this.name = 'RecorderError';
  }
}

/** The `adb shell screenrecord` process, as far as the recorder uses it. */
interface RecordProcess {
  exitCode: number | null;
  stdout: { on(ev: 'data', fn: (b: Buffer) => void): unknown } | null;
  stderr: { on(ev: 'data', fn: (b: Buffer) => void): unknown } | null;
  once(ev: 'exit' | 'close' | 'error', fn: (e?: unknown) => void): unknown;
  kill(): boolean;
}

interface Active { child: RecordProcess; exited: Promise<void>; stopping: boolean }

/**
 * Device screen recording via `adb shell screenrecord`. The recording runs on the device and writes one file per
 * recording there; ending it sends SIGINT so the MP4 is finished. The file stays on the phone until `remove`, so a
 * copy that fails can be tried again.
 */
export class ScreenRecorder {
  private readonly active = new Map<string, Active>();

  constructor(private readonly adb: AdbClient) {}

  /** Where a new recording goes on the phone: a name of its own, so it never replaces one that is not copied yet. */
  newFile(): string {
    return `${FOLDER}/mobpilot-recording-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}.mp4`;
  }

  /** Starts recording into `file`. `onEnd`: the phone ended it by itself (its limit, a full phone, a pulled cable). */
  async start(id: string, file: string, onEnd: () => void = () => undefined): Promise<void> {
    assertSerial(id);
    if (this.active.has(id)) throw new RecorderError('This phone is already recording its screen.');
    await this.adb.shell(id, ['rm', '-f', OLD_FILE]).catch(() => '');
    const child: RecordProcess = spawn(sdkTool('adb'), ['-s', id, 'shell', 'screenrecord', '--bit-rate', '4000000', '--time-limit', String(MAX_RECORD_SECONDS), file], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let said = '';
    const hear = (b: Buffer): void => { said = (said + b.toString('utf8')).slice(-600); };
    child.stdout?.on('data', hear);
    child.stderr?.on('data', hear);
    const exited = new Promise<void>((done) => {
      child.once('close', () => done());
      // Its last words may still be on the way; a process that inherited the pipe must not hold the wait for ever.
      child.once('exit', () => { setTimeout(done, 200); });
      child.once('error', (e) => { said ||= (e as Error | undefined)?.message ?? ''; done(); });
    });
    const entry: Active = { child, exited, stopping: false };
    this.active.set(id, entry);
    // screenrecord exits at once when it can't record.
    if (await Promise.race([exited.then(() => true), delay(700).then(() => false)])) {
      this.active.delete(id);
      const why = said.replace(/\s+/g, ' ').trim();
      throw new RecorderError(why
        ? `The phone could not record its screen. It said: ${why}`
        : 'The phone could not record its screen and gave no reason. Its screen may be locked or protected by the app, or its Android has no screenrecord.');
    }
    void exited.then(() => {
      if (entry.stopping) return;
      if (this.active.get(id) === entry) this.active.delete(id);
      onEnd();
    });
  }

  /** Ends the recording on the phone and waits until its file is finished. Does nothing when none runs. */
  async stop(id: string): Promise<void> {
    const a = this.active.get(id);
    if (a) a.stopping = true;
    const told = await this.adb.shell(id, ['pkill', '-INT', 'screenrecord']).then(() => true, () => false);
    if (a) {
      await Promise.race([a.exited, delay(told ? 10_000 : 500)]);
      // Closing the connection ends the recording on the phone as well.
      if (a.child.exitCode === null) a.child.kill();
      this.active.delete(id);
    }
    // The process is gone once the file is complete. (An unplugged phone can't be asked: it ended by itself.)
    for (let i = 0; i < 20; i++) {
      const pid = await this.adb.shell(id, ['pidof', 'screenrecord']).catch(() => '');
      if (!pid.trim()) break;
      await delay(250);
    }
  }

  /** Copies a finished recording to this PC, and checks that all of it arrived. */
  async copy(id: string, file: string, to: string): Promise<void> {
    try {
      await this.adb.run(['-s', id, 'pull', file, to], { timeoutMs: COPY_TIMEOUT_MS });
    } catch (e) {
      if (/does not exist|No such file/i.test((e as Error).message)) throw new RecorderError('Nothing was recorded on the phone.', true);
      throw e;
    }
    const got = (await stat(to)).size;
    const want = await this.size(id, file);
    if (want !== undefined && want !== got) throw new RecorderError(`Only part of the video was copied (${got} of ${want} bytes).`);
    if (got < 1024) throw new RecorderError('The recording is empty: the app may protect its screen (FLAG_SECURE), or nothing was captured.', true);
  }

  /** A recording's size on a phone, or undefined when the phone can't say (or doesn't have it). */
  async size(id: string, file: string): Promise<number | undefined> {
    const n = Number((await this.adb.shell(id, ['stat', '-c', '%s', file]).catch(() => '')).trim() || NaN);
    return Number.isFinite(n) ? n : undefined;
  }

  async remove(id: string, file: string): Promise<void> {
    await this.adb.shell(id, ['rm', '-f', file]);
  }
}
