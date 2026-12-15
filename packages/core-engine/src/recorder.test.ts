import { EventEmitter } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const spawned: string[][] = [];
class Child extends EventEmitter {
  exitCode: number | null = null;
  stdout = null;
  stderr = null;
  kill(): boolean { this.exitCode = 1; this.emit('close'); return true; }
}
vi.mock('node:child_process', async (orig) => {
  const real = await orig<typeof import('node:child_process')>();
  const spawn = (_cmd: string, args: string[]) => { spawned.push(args); return new Child(); };
  return { ...real, spawn, default: { ...real, spawn } };
});
const { AdbClient } = await import('./adb/client');
const { AdbError } = await import('./adb/exec');
const { ScreenRecorder } = await import('./recorder');

let dir: string;
beforeEach(async () => { spawned.length = 0; dir = await mkdtemp(join(tmpdir(), 'mp-recorder-')); });
afterEach(() => rm(dir, { recursive: true, force: true }));

/** A phone holding one video of `onPhone` bytes, of which a copy brings `copied`. */
const phone = (onPhone: number, copied = onPhone) => {
  const calls: { args: string[]; timeoutMs?: number }[] = [];
  const recorder = new ScreenRecorder(new AdbClient(async (args, opts) => {
    calls.push({ args, timeoutMs: opts?.timeoutMs });
    if (args[2] === 'pull') await writeFile(args[4]!, Buffer.alloc(copied));
    return Buffer.from(args.includes('stat') ? `${onPhone}\n` : '');
  }));
  return { recorder, calls };
};

describe('ScreenRecorder', () => {
  it('should give a 3-minute video far more time to copy than adb commands get', async () => {
    const { recorder, calls } = phone(90_000);

    await recorder.copy('PHONE', '/sdcard/mobpilot-recording-a.mp4', join(dir, 'v.mp4'));

    expect(calls[0]!.args.slice(0, 3)).toEqual(['-s', 'PHONE', 'pull']);
    expect(calls[0]!.timeoutMs).toBe(600_000);
  });

  it('should refuse a video that arrived only in part, so it is copied again', async () => {
    const { recorder } = phone(90_000, 40_000);

    await expect(recorder.copy('PHONE', '/sdcard/mobpilot-recording-a.mp4', join(dir, 'v.mp4'))).rejects.toMatchObject({ message: expect.stringContaining('40000 of 90000'), nothing: false });
  });

  it('should tell an empty or missing video, which is not worth another try, from a failed copy', async () => {
    await expect(phone(0).recorder.copy('PHONE', '/sdcard/mobpilot-recording-a.mp4', join(dir, 'v.mp4'))).rejects.toMatchObject({ nothing: true });

    const missing = new ScreenRecorder(new AdbClient(async (args) => { throw new AdbError("remote object '/sdcard/x.mp4' does not exist", args, 1); }));
    await expect(missing.copy('PHONE', '/sdcard/mobpilot-recording-a.mp4', join(dir, 'v.mp4'))).rejects.toMatchObject({ nothing: true });
    const unplugged = new ScreenRecorder(new AdbClient(async (args) => { throw new AdbError("device 'PHONE' not found", args, 1); }));
    await expect(unplugged.copy('PHONE', '/sdcard/mobpilot-recording-a.mp4', join(dir, 'v.mp4'))).rejects.toBeInstanceOf(AdbError);
  });

  it('should refuse a phone id that adb would read as an option, before anything runs', async () => {
    await expect(phone(1).recorder.start('-H evil', '/sdcard/mobpilot-recording-a.mp4')).rejects.toThrow();
    expect(spawned).toEqual([]);
  });

  it('should name every recording differently', () => {
    const { recorder } = phone(1);
    const names = new Set(Array.from({ length: 50 }, () => recorder.newFile()));
    expect(names.size).toBe(50);
    for (const n of names) expect(n).toMatch(/^\/sdcard\/mobpilot-recording-[a-z0-9]+\.mp4$/);
  });
});
