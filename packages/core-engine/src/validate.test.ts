import { describe, expect, it } from 'vitest';
import { AdbClient } from './adb/client';
import { DeviceEngine } from './device-engine';
import { escapeInputText } from './parse/input';
import { assertAvdName, assertPackageName, assertSerial } from './validate';

/** A fake adb that records every call instead of running anything. */
function recordingEngine(): { engine: DeviceEngine; calls: string[][] } {
  const calls: string[][] = [];
  const engine = new DeviceEngine(new AdbClient(async (args) => { calls.push(args); return Buffer.from(''); }));
  return { engine, calls };
}

const INJECTIONS = ['com.app; reboot', 'com.app && rm -rf /sdcard', 'com.app$(reboot)', 'com.app`id`', 'com.app\nreboot', '-p', 'app', '.com.app', 'com..app'];

describe('argument validation', () => {
  it('accepts real serials, packages and AVD names', () => {
    for (const s of ['emulator-5554', 'R5CT1234ABC', '192.168.1.5:5555', 'adb-R5CT123-xYz._adb-tls-connect._tcp']) {
      expect(assertSerial(s)).toBe(s);
    }
    for (const p of ['com.example.app', 'com.shop.app_2', 'org.a.b.c']) expect(assertPackageName(p)).toBe(p);
    expect(assertAvdName('Pixel_8_API_34')).toBe('Pixel_8_API_34');
  });

  it('rejects shell metacharacters, option-looking values and malformed names', () => {
    for (const p of INJECTIONS) expect(() => assertPackageName(p), p).toThrow(/Invalid Android package/);
    for (const s of ['EMU1; reboot', '-a', '', 'a b', 'x\ny']) expect(() => assertSerial(s), s).toThrow(/Invalid device id/);
    for (const n of ['-wipe-data', 'a;b', '']) expect(() => assertAvdName(n), n).toThrow(/Invalid emulator name/);
  });

  it('errors are named BadRequestError so the API answers 400', () => {
    try { assertPackageName('a;b'); } catch (e) { expect((e as Error).name).toBe('BadRequestError'); }
  });
});

describe('DeviceEngine never sends unchecked values to adb', () => {
  it.each(['launchApp', 'killApp', 'uninstallApp', 'packageDump'] as const)('%s rejects an injected package name before calling adb', async (method) => {
    const { engine, calls } = recordingEngine();
    await expect(engine[method]('EMU1', 'com.app; reboot')).rejects.toThrow(/Invalid Android package/);
    expect(calls).toEqual([]);
  });

  it('rejects an injected serial before calling adb', async () => {
    const { engine, calls } = recordingEngine();
    await expect(engine.tap('EMU1;reboot', 1, 2)).rejects.toThrow(/Invalid device id/);
    await expect(engine.screenshot('-a')).rejects.toThrow(/Invalid device id/);
    expect(calls).toEqual([]);
  });

  it('types multi-line text one line at a time with ENTER between, never sending a newline', async () => {
    const { engine, calls } = recordingEngine();
    await engine.inputText('EMU1', 'first line\nreboot\r\nlast');
    expect(calls.map((c) => c.slice(3).join(' '))).toEqual([
      'input text first%sline', 'input keyevent 66', 'input text reboot', 'input keyevent 66', 'input text last',
    ]);
    expect(calls.flat().some((a) => /[\r\n]/.test(a))).toBe(false);
  });

  it('escapes every shell-special character in typed text', () => {
    const special = [';', '|', '&', '$', '`', '(', ')', '<', '>', '*', '?', '[', ']', '{', '}', '#', '!', '"', "'", '~'];
    for (const c of special) expect(escapeInputText(`a${c}b`), c).toBe(`a\\${c}b`);
    expect(() => escapeInputText('a\nb')).toThrow();
  });
});

describe('long press and permissions', () => {
  it('long press is a swipe that does not move, with a bounded duration', async () => {
    const { engine, calls } = recordingEngine();
    await engine.longPress('EMU1', 540.4, 1200.6, 2000);
    await engine.longPress('EMU1', 10, 10, 999_999);
    expect(calls.map((c) => c.slice(3).join(' '))).toEqual(['input swipe 540 1201 540 1201 2000', 'input swipe 10 10 10 10 10000']);
  });

  it('grants and revokes with pm, and rejects injected permission names before calling adb', async () => {
    const { engine, calls } = recordingEngine();
    await engine.setPermission('EMU1', 'com.shop.app', 'android.permission.CAMERA', true);
    await engine.setPermission('EMU1', 'com.shop.app', 'android.permission.CAMERA', false);
    expect(calls.map((c) => c.slice(3).join(' '))).toEqual(['pm grant com.shop.app android.permission.CAMERA', 'pm revoke com.shop.app android.permission.CAMERA']);
    await expect(engine.setPermission('EMU1', 'com.shop.app', 'android.permission.CAMERA; reboot', false)).rejects.toThrow(/Invalid Android permission/);
    expect(calls).toHaveLength(2);
  });
});
