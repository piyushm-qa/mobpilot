import { describe, it, expect } from 'vitest';
import { AdbClient } from './client';
import { fakeRunner, argsInclude } from './test-utils';

describe('AdbClient', () => {
  it('run() returns stdout as utf8 text', async () => {
    const adb = new AdbClient(
      fakeRunner([{ match: argsInclude('devices'), out: 'List of devices\n' }]),
    );
    expect(await adb.run(['devices'])).toBe('List of devices\n');
  });

  it('shell() prefixes -s <serial> shell', async () => {
    const adb = new AdbClient(
      fakeRunner([
        { match: argsInclude('-s', 'EMU1', 'shell', 'echo'), out: 'hi\n' },
      ]),
    );
    expect(await adb.shell('EMU1', ['echo', 'hi'])).toBe('hi\n');
  });

  it('shellRaw() returns raw bytes from exec-out', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    const adb = new AdbClient(
      fakeRunner([{ match: argsInclude('exec-out', 'screencap'), out: png }]),
    );
    expect(await adb.shellRaw('EMU1', ['screencap', '-p'])).toEqual(png);
  });
});
