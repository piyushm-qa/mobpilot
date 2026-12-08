import { describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentDeviceDriver, type AgentDeviceRun } from './driver';
import { DeviceEngine } from '../device-engine';
import { AdbClient } from '../adb/client';
import { argsInclude, fakeRunner } from '../adb/test-utils';

type Call = { args: string[]; stdin?: string };

/** A fake agent-device: records every call and answers from `reply` (throw to fail). */
function fakeAgentDevice(reply: (args: string[]) => Record<string, unknown> = () => ({})): { run: AgentDeviceRun; calls: Call[] } {
  const calls: Call[] = [];
  const run: AgentDeviceRun = async (args, call) => {
    calls.push({ args, stdin: call?.stdin });
    return reply(args);
  };
  return { run, calls };
}

const cmd = (c: Call): string => c.args.slice(0, c.args.indexOf('--platform') >= 0 ? c.args.indexOf('--platform') : undefined).join(' ');
const SERIAL = 'emulator-5554';
const TARGET = ['--platform', 'android', '--serial', SERIAL, '--session', 'mobpilot-emulator-5554'];

describe('AgentDeviceDriver', () => {
  it('opens one session per phone with the real keyboard, then sends actions in it', async () => {
    const { run, calls } = fakeAgentDevice();
    const d = new AgentDeviceDriver(run);
    await d.tap(SERIAL, 100.4, 200.6);
    await d.tap(SERIAL, 5, 6);
    expect(calls.map(cmd)).toEqual(['open --no-test-ime', 'press 100 201', 'press 5 6']);
    expect(calls[1]!.args).toEqual(['press', '100', '201', ...TARGET]);
  });

  it('frees the phone for an Appium run by closing only its own session, and reopens on the next action', async () => {
    const { run, calls } = fakeAgentDevice();
    const d = new AgentDeviceDriver(run);
    await d.release(SERIAL); // nothing open yet: no call
    await d.tap(SERIAL, 1, 2);
    await d.release(SERIAL);
    await d.tap(SERIAL, 3, 4);
    await d.releaseAll();
    expect(calls.map(cmd)).toEqual(['open --no-test-ime', 'press 1 2', 'close', 'open --no-test-ime', 'press 3 4', 'close']);
    expect(calls[2]!.args).toEqual(['close', ...TARGET]);
    expect(calls.some((c) => c.args.includes('--all'))).toBe(false);
  });

  it('keeps typed text after `--`, so "--session=x" is text and not a flag', async () => {
    const { run, calls } = fakeAgentDevice();
    await new AgentDeviceDriver(run).inputText(SERIAL, '--session=evil');
    expect(calls[1]!.args).toEqual(['type', ...TARGET, '--', '--session=evil']);
  });

  it('types multi-line text one line at a time with Return between lines', async () => {
    const { run, calls } = fakeAgentDevice();
    await new AgentDeviceDriver(run).inputText(SERIAL, 'a\n\nb');
    expect(calls.slice(1).map((c) => c.args[0] === 'type' ? `type ${c.args.at(-1)}` : cmd(c))).toEqual(['type a', 'keyboard enter', 'keyboard enter', 'type b']);
  });

  it('swipes as a timed pan (dx, dy, duration), like adb input swipe', async () => {
    const { run, calls } = fakeAgentDevice();
    await new AgentDeviceDriver(run).swipe(SERIAL, { x: 500, y: 1500 }, { x: 500, y: 500 }, 400);
    expect(cmd(calls[1]!)).toBe('gesture pan 500 1500 0 -1000 400');
  });

  it('maps keys it can press and leaves MENU/DEL/TAB to adb', async () => {
    const { run, calls } = fakeAgentDevice();
    const d = new AgentDeviceDriver(run);
    expect(await d.pressKey(SERIAL, 'BACK')).toBe(true);
    expect(await d.pressKey(SERIAL, 'VOLUME_UP')).toBe(true);
    expect(await d.pressKey(SERIAL, 'DEL')).toBe(false);
    expect(calls.slice(1).map(cmd)).toEqual(['back --system', 'hardware-button volume-up']);
  });

  it('reads the full raw tree and maps it to UiNodes with refs', async () => {
    const { run, calls } = fakeAgentDevice((a) => (a[0] === 'snapshot' ? { nodes: [{ index: 0, ref: 'e0', type: 'android.widget.Button', label: 'OK', rect: { x: 0, y: 0, width: 10, height: 10 } }] } : {}));
    const tree = await new AgentDeviceDriver(run).uiTree(SERIAL);
    expect(cmd(calls[1]!)).toBe('snapshot --raw --force-full');
    expect(tree.children[0]).toMatchObject({ text: 'OK', ref: 'e0', className: 'android.widget.Button' });
  });

  it('reopens a dropped session once and repeats the command', async () => {
    let dropped = true;
    const { run, calls } = fakeAgentDevice((a) => {
      if (a[0] === 'press' && dropped) { dropped = false; throw Object.assign(new Error('No active session.'), { code: 'SESSION_NOT_FOUND' }); }
      return {};
    });
    await new AgentDeviceDriver(run).tap(SERIAL, 1, 2);
    expect(calls.map(cmd)).toEqual(['open --no-test-ime', 'press 1 2', 'open --no-test-ime', 'press 1 2']);
  });

  it('does not repeat a command that failed for another reason', async () => {
    const { run, calls } = fakeAgentDevice((a) => { if (a[0] === 'press') throw Object.assign(new Error('target moved'), { code: 'COMMAND_FAILED' }); return {}; });
    await expect(new AgentDeviceDriver(run).tap(SERIAL, 1, 2)).rejects.toThrow('target moved');
    expect(calls.filter((c) => c.args[0] === 'press')).toHaveLength(1);
  });

  it('reads the screenshot file agent-device wrote', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mp-ad-'));
    const { run } = fakeAgentDevice((a) => {
      if (a[0] !== 'screenshot') return {};
      writeFileSync(a[1]!, Buffer.from('PNGDATA'));
      return { path: a[1] };
    });
    expect((await new AgentDeviceDriver(run, () => dir).screenshot(SERIAL)).toString()).toBe('PNGDATA');
  });

  it('refuses an install path that would read as a flag', async () => {
    const { run } = fakeAgentDevice();
    await expect(new AgentDeviceDriver(run).installApp(SERIAL, '--force')).rejects.toThrow(/Not an app file path/);
  });

  it('measures frames and memory in a session bound to the app', async () => {
    const { run, calls } = fakeAgentDevice((a) => {
      if (a[0] === 'perf' && a[1] === 'frames') return { totalFrameCount: 120, droppedFrameCount: 6, droppedFramePercent: 5, sampleWindowMs: 2000 };
      if (a[0] === 'perf' && a[1] === 'memory') return { memory: { totalPssKb: 204800, totalRssKb: 307200, topConsumers: [{ name: 'Dalvik Heap', pssKb: 51200 }] } };
      return {};
    });
    const p = await new AgentDeviceDriver(run).perf(SERIAL, 'com.shop');
    expect(calls[0]!.args.slice(0, 3)).toEqual(['open', 'com.shop', '--no-test-ime']);
    expect(p.frames).toEqual({ totalFrameCount: 120, droppedFrameCount: 6, droppedFramePercent: 5, sampleWindowMs: 2000 });
    expect(p.memory?.totalPssKb).toBe(204800);
    expect(p.unavailable).toEqual({});
  });
});

describe('DeviceEngine with agent-device', () => {
  const adbRoutes = [
    { match: argsInclude('shell', 'input', 'tap'), out: '' },
    { match: argsInclude('shell', 'input', 'keyevent'), out: '' },
  ];

  function setup(opts: { sees?: boolean; throws?: Error; mode?: 'agent-device' | 'adb' } = {}) {
    const adbCalls: string[][] = [];
    const adb = new AdbClient(async (args) => { adbCalls.push(args); return fakeRunner(adbRoutes)(args); });
    const { run, calls } = fakeAgentDevice((a) => {
      if (a[0] === 'devices') {
        if (opts.throws) throw opts.throws;
        return { devices: opts.sees === false ? [] : [{ id: SERIAL, platform: 'android' }] };
      }
      return {};
    });
    const e = new DeviceEngine(adb, undefined, undefined, { agentDevice: new AgentDeviceDriver(run), phoneDriver: () => opts.mode ?? 'agent-device' });
    return { e, calls, adbCalls };
  }

  it('drives a phone agent-device lists through agent-device', async () => {
    const { e, calls, adbCalls } = setup();
    await e.tap(SERIAL, 10, 20);
    expect(calls.map((c) => c.args[0])).toEqual(['devices', 'open', 'press']);
    expect(adbCalls).toEqual([]);
    expect(await e.driverFor(SERIAL)).toEqual({ driver: 'agent-device' });
  });

  it('uses adb when Settings choose adb', async () => {
    const { e, calls, adbCalls } = setup({ mode: 'adb' });
    await e.tap(SERIAL, 10, 20);
    expect(calls).toEqual([]);
    expect(adbCalls[0]).toEqual(['-s', SERIAL, 'shell', 'input', 'tap', '10', '20']);
    expect((await e.driverFor(SERIAL)).reason).toMatch(/set to adb/);
  });

  it('falls back to adb, with the reason, when agent-device cannot run or does not see the phone', async () => {
    const broken = setup({ throws: new Error('could not start: spawn ENOENT') });
    await broken.e.tap(SERIAL, 1, 1);
    expect(broken.adbCalls).toHaveLength(1);
    expect((await broken.e.driverFor(SERIAL)).reason).toMatch(/can't run here: could not start/);

    const unseen = setup({ sees: false });
    await unseen.e.tap(SERIAL, 1, 1);
    expect(unseen.adbCalls).toHaveLength(1);
    expect((await unseen.e.driverFor(SERIAL)).reason).toBe('agent-device does not list this phone');
  });

  it('does not repeat a failed agent-device action with adb (it may have landed)', async () => {
    const adbCalls: string[][] = [];
    const adb = new AdbClient(async (args) => { adbCalls.push(args); return Buffer.from(''); });
    const { run } = fakeAgentDevice((a) => {
      if (a[0] === 'devices') return { devices: [{ id: SERIAL }] };
      if (a[0] === 'press') throw Object.assign(new Error('dispatched: unknown'), { code: 'COMMAND_FAILED' });
      return {};
    });
    const e = new DeviceEngine(adb, undefined, undefined, { agentDevice: new AgentDeviceDriver(run) });
    await expect(e.tap(SERIAL, 1, 1)).rejects.toThrow('dispatched: unknown');
    expect(adbCalls).toEqual([]);
  });

  it('falls back to adb when the agent-device process could not start (nothing was sent)', async () => {
    const adbCalls: string[][] = [];
    const adb = new AdbClient(async (args) => { adbCalls.push(args); return Buffer.from(''); });
    const { run } = fakeAgentDevice((a) => {
      if (a[0] === 'devices') return { devices: [{ id: SERIAL }] };
      if (a[0] === 'open') throw Object.assign(new Error('agent-device could not start: spawn ENOENT'), { code: 'UNAVAILABLE' });
      return {};
    });
    const e = new DeviceEngine(adb, undefined, undefined, { agentDevice: new AgentDeviceDriver(run) });
    await e.tap(SERIAL, 3, 4);
    expect(adbCalls[0]).toEqual(['-s', SERIAL, 'shell', 'input', 'tap', '3', '4']);
    expect((await e.driverFor(SERIAL)).driver).toBe('adb');
  });

  it('presses DEL with adb even when agent-device drives the phone', async () => {
    const { e, adbCalls } = setup();
    await e.pressKey(SERIAL, 'DEL');
    expect(adbCalls[0]).toEqual(['-s', SERIAL, 'shell', 'input', 'keyevent', '67']);
  });

  it('keeps the live mirror on the fast capture', async () => {
    const adbCalls: string[][] = [];
    const adb = new AdbClient(async (args) => { adbCalls.push(args); return Buffer.from('PNG'); });
    const { run, calls } = fakeAgentDevice((a) => (a[0] === 'devices' ? { devices: [{ id: SERIAL }] } : {}));
    const e = new DeviceEngine(adb, undefined, undefined, { agentDevice: new AgentDeviceDriver(run) });
    expect((await e.mirrorFrame(SERIAL)).toString()).toBe('PNG');
    expect(calls).toEqual([]);
    expect(adbCalls[0]).toEqual(['-s', SERIAL, 'exec-out', 'screencap', '-p']);
  });

  it('rejects a device id that would read as a flag before calling agent-device', async () => {
    const { e, calls } = setup();
    // driverFor() lists devices first; the serial check stops the action itself.
    await expect(e.tap('--serial', 1, 1)).rejects.toThrow(/Invalid device id/);
    expect(calls.filter((c) => c.args[0] !== 'devices')).toEqual([]);
  });
});

describe('DeviceEngine.performance', () => {
  const dumpsys = [
    { match: argsInclude('dumpsys', 'cpuinfo'), out: 'Load: 1.0\n23.5% TOTAL: 10% user + 13.5% kernel' },
    { match: argsInclude('dumpsys', 'battery'), out: '  level: 81\n  temperature: 312\n' },
    { match: argsInclude('dumpsys', 'meminfo'), out: '        TOTAL PSS:   153600   TOTAL RSS: 200000' },
  ];

  it('combines agent-device frames and memory with dumpsys CPU and battery', async () => {
    const { run } = fakeAgentDevice((a) => {
      if (a[0] === 'devices') return { devices: [{ id: SERIAL }] };
      if (a[1] === 'frames') return { totalFrameCount: 200, droppedFrameCount: 14, droppedFramePercent: 7, sampleWindowMs: 3000, refreshRateHz: 60 };
      if (a[1] === 'memory') return { totalPssKb: 204800, totalRssKb: 307200 };
      return {};
    });
    const e = new DeviceEngine(new AdbClient(fakeRunner(dumpsys)), undefined, undefined, { agentDevice: new AgentDeviceDriver(run) });
    const r = await e.performance(SERIAL, 'com.shop');
    expect(r).toMatchObject({
      driver: 'agent-device', package: 'com.shop',
      frames: { totalFrames: 200, droppedFrames: 14, droppedPercent: 7, windowMs: 3000, refreshRateHz: 60 },
      memory: { pssMb: 200, rssMb: 300 },
      cpuPercent: 23.5,
      battery: { level: 81, temperatureC: 31.2 },
      unavailable: {},
    });
  });

  it('names what it could not measure instead of reporting 0', async () => {
    const e = new DeviceEngine(new AdbClient(fakeRunner([
      { match: argsInclude('dumpsys', 'cpuinfo'), out: 'no data' },
      { match: argsInclude('dumpsys', 'battery'), out: '' },
      { match: argsInclude('dumpsys', 'meminfo'), out: 'No process found for: com.shop' },
    ])));
    const r = await e.performance(SERIAL, 'com.shop');
    expect(r.driver).toBe('adb');
    expect(r.cpuPercent).toBeUndefined();
    expect(r.memory).toBeUndefined();
    expect(Object.keys(r.unavailable).sort()).toEqual(['battery', 'cpu', 'frames', 'memory']);
    expect(r.unavailable['memory']).toMatch(/not running/);
  });

  it('reports no frames drawn instead of 0% dropped', async () => {
    const { run } = fakeAgentDevice((a) => {
      if (a[0] === 'devices') return { devices: [{ id: SERIAL }] };
      if (a[1] === 'frames') return { totalFrameCount: 0, droppedFrameCount: 0 };
      if (a[1] === 'memory') return { totalPssKb: 1024 };
      return {};
    });
    const e = new DeviceEngine(new AdbClient(fakeRunner(dumpsys)), undefined, undefined, { agentDevice: new AgentDeviceDriver(run) });
    const r = await e.performance(SERIAL, 'com.shop');
    expect(r.frames).toBeUndefined();
    expect(r.unavailable['frames']).toMatch(/no frames were drawn/);
  });
});
