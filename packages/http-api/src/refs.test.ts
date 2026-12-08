import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AdbClient, AgentDeviceDriver, DeviceEngine, type AgentDeviceRun } from '@mobpilot/core-engine';
import { createServer, type MobPilotServer } from './server';

const TOKEN = 'test-token';
const H = { 'x-mobpilot-token': TOKEN };
const SERIAL = 'emulator-5554';

/** Two screens agent-device could report: refs are per snapshot, so e1 is a different button on each. */
const SCREEN_A = [
  { index: 0, ref: 'e0', type: 'android.widget.FrameLayout', rect: { x: 0, y: 0, width: 1080, height: 2400 } },
  { index: 1, parentIndex: 0, ref: 'e1', type: 'android.widget.Button', label: 'Log in', clickable: true, rect: { x: 100, y: 1000, width: 200, height: 100 } },
  { index: 2, parentIndex: 0, ref: 'e2', type: 'android.widget.Button', label: 'Sign up', clickable: true, rect: { x: 100, y: 1200, width: 200, height: 100 } },
];
const SCREEN_B = [
  { index: 0, ref: 'e0', type: 'android.widget.FrameLayout', rect: { x: 0, y: 0, width: 1080, height: 2400 } },
  { index: 1, parentIndex: 0, ref: 'e1', type: 'android.widget.Button', label: 'Delete account', clickable: true, rect: { x: 600, y: 300, width: 200, height: 100 } },
];

let dir: string;
let srv: MobPilotServer;
let presses: string[];
let screen: typeof SCREEN_A;
let sees: boolean;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mp-refs-'));
  presses = [];
  screen = SCREEN_A;
  sees = true;
  const run: AgentDeviceRun = async (args) => {
    if (args[0] === 'devices') return { devices: sees ? [{ id: SERIAL, platform: 'android' }] : [] };
    if (args[0] === 'snapshot') return { nodes: screen };
    if (args[0] === 'press') presses.push(`${args[1]} ${args[2]}`);
    if (args[0] === 'perf' && args[1] === 'frames') return { totalFrameCount: 90, droppedFrameCount: 9, droppedFramePercent: 10 };
    if (args[0] === 'perf' && args[1] === 'memory') return { totalPssKb: 102400 };
    return {};
  };
  const adb = new AdbClient(async (args) => {
    const cmd = args.join(' ');
    if (cmd.includes('dumpsys activity')) return Buffer.from('  mResumedActivity: ActivityRecord{1 u0 com.shop/.MainActivity t1}');
    if (cmd.includes('dumpsys cpuinfo')) return Buffer.from('12.5% TOTAL: 5% user');
    if (cmd.includes('dumpsys battery')) return Buffer.from('  level: 90\n  temperature: 300\n');
    return Buffer.from('');
  });
  srv = await createServer({
    workspaceRoot: dir, token: TOKEN, apiBaseUrl: 'http://127.0.0.1:0', watchIntervalMs: 60_000,
    engine: new DeviceEngine(adb, undefined, undefined, { agentDevice: new AgentDeviceDriver(run) }),
    runtime: { runtimeDir: join(dir, 'rt'), nodeBin: process.execPath },
  });
});
afterEach(async () => {
  await srv.app.close();
  await rm(dir, { recursive: true, force: true });
});

const tree = () => srv.app.inject({ url: `/api/v1/devices/${SERIAL}/ui-tree?format=compact`, headers: H });
const tapRef = (ref: string) => srv.app.inject({ method: 'POST', url: `/api/v1/devices/${SERIAL}/tap-element`, headers: H, payload: { ref } });

describe('tapping by ref', () => {
  it('shows refs in the compact tree and taps the element centre', async () => {
    expect((await tree()).json().text).toMatch(/ref=e1 Button text="Log in"/);
    const r = await tapRef('e1');
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ tapped: { x: 200, y: 1050 }, element: 'Log in' });
    expect(presses).toEqual(['200 1050']);
  });

  it('refuses a ref once anything has acted on the screen since get_ui_tree', async () => {
    await tree();
    expect((await tapRef('e1')).statusCode).toBe(200);
    const stale = await tapRef('e2');
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error).toMatch(/Call get_ui_tree again/);
    // A raw tap counts as acting too.
    await tree();
    await srv.app.inject({ method: 'POST', url: `/api/v1/devices/${SERIAL}/input`, headers: H, payload: { action: 'tap', x: 1, y: 1 } });
    expect((await tapRef('e2')).statusCode).toBe(409);
    await tree();
    expect((await tapRef('@e2')).statusCode).toBe(200);
  });

  it("uses the agent's own tree, not one the Inspector fetched since", async () => {
    await tree();
    screen = SCREEN_B; // the user's Inspector reads the (changed) screen; e1 now names another button there
    expect((await srv.app.inject({ url: `/api/v1/devices/${SERIAL}/ui-tree`, headers: H })).statusCode).toBe(200);
    const r = await tapRef('e1');
    expect(r.json().element).toBe('Log in');
    expect(presses).toEqual(['200 1050']);
  });

  it('explains a ref it cannot use', async () => {
    expect((await tapRef('e1')).statusCode).toBe(409); // no get_ui_tree yet
    await tree();
    expect((await tapRef('e99')).statusCode).toBe(404);
    const bad = await tapRef('e1; reboot');
    expect(bad.statusCode).toBe(400);
    const both = await srv.app.inject({ method: 'POST', url: `/api/v1/devices/${SERIAL}/tap-element`, headers: H, payload: { ref: 'e1', selector: '~x' } });
    expect(both.statusCode).toBe(400);
    expect(presses).toEqual([]);
  });

  it('long-presses by ref', async () => {
    await tree();
    const r = await srv.app.inject({ method: 'POST', url: `/api/v1/devices/${SERIAL}/long-press`, headers: H, payload: { ref: 'e2', durationMs: 300 } });
    expect(r.statusCode).toBe(200);
    expect(r.json().pressed).toEqual({ x: 200, y: 1250 });
  });
});

describe('driver line and performance', () => {
  it('says when the phone fell back to adb, and why', async () => {
    sees = false;
    expect((await tree()).json().text).toMatch(/^Foreground: com\.shop\/\.MainActivity\nDriver: adb \(agent-device does not list this phone\)\n/);
  });

  it('measures the foreground app when no package is given', async () => {
    const r = await srv.app.inject({ url: `/api/v1/devices/${SERIAL}/performance`, headers: H });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({
      package: 'com.shop', driver: 'agent-device',
      frames: { totalFrames: 90, droppedFrames: 9, droppedPercent: 10 },
      memory: { pssMb: 100 }, cpuPercent: 12.5, battery: { level: 90, temperatureC: 30 },
    });
  });
});
