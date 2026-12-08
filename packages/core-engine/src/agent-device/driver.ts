import { randomUUID } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { KeyCode, Point, UiNode } from '@mobpilot/shared';
import { parseAgentDeviceSnapshot, type AgentDeviceSnapshot } from './snapshot';
import { BadRequestError } from '../validate';

/** Runs `agent-device <args> --json` and resolves with the envelope's `data` (see appium-runner's makeJsonCliRunner). */
export type AgentDeviceRun = (args: string[], call?: { stdin?: string; timeoutMs?: number }) => Promise<Record<string, unknown>>;

/** Frame and memory evidence from `agent-device perf`, as reported, plus the raw answers. */
export interface AgentDevicePerf {
  frames?: { totalFrameCount?: number; droppedFrameCount?: number; droppedFramePercent?: number; sampleWindowMs?: number; refreshRateHz?: number };
  memory?: { totalPssKb?: number; totalRssKb?: number; topConsumers?: { name: string; pssKb: number }[] };
  /** Why a metric is missing (the tool's own message), keyed by metric. */
  unavailable: Partial<Record<'frames' | 'memory', string>>;
}

const errCode = (e: unknown): string | undefined => (e && typeof e === 'object' && 'code' in e ? String((e as { code: unknown }).code) : undefined);

/** Keys agent-device presses itself; the others (MENU, DEL, TAB) have no agent-device command. */
const KEY_COMMANDS: Partial<Record<KeyCode, string[]>> = {
  HOME: ['home'],
  BACK: ['back', '--system'],
  APP_SWITCH: ['app-switcher'],
  ENTER: ['keyboard', 'enter'],
  VOLUME_UP: ['hardware-button', 'volume-up'],
  VOLUME_DOWN: ['hardware-button', 'volume-down'],
  POWER: ['hardware-button', 'power'],
};

/**
 * An Android phone driven through agent-device: one named session per phone (MobPilot's own names, in
 * MobPilot's own state folder). agent-device still talks to the phone over adb; MobPilot no longer builds
 * adb input/uiautomator/screencap commands itself for these actions.
 *
 * Every command lists MobPilot's flags first and puts free text last after `--`, so text the agent types
 * (even "--session=x") stays text.
 */
export class AgentDeviceDriver {
  private readonly opening = new Map<string, Promise<void>>();
  /** App each session is bound to (perf commands measure the session app). */
  private readonly sessionApp = new Map<string, string | undefined>();

  constructor(
    private readonly run: AgentDeviceRun,
    private readonly tmp: () => string = tmpdir,
  ) {}

  static sessionFor(serial: string): string {
    return `mobpilot-${serial.replace(/[^A-Za-z0-9_-]/g, '_')}`.slice(0, 120);
  }

  private target(serial: string): string[] {
    return ['--platform', 'android', '--serial', serial, '--session', AgentDeviceDriver.sessionFor(serial)];
  }

  /** True when agent-device lists this phone. Throws when agent-device itself can't run. */
  async sees(serial: string): Promise<boolean> {
    const data = await this.run(['devices', '--platform', 'android'], { timeoutMs: 60_000 });
    const devices = Array.isArray(data['devices']) ? (data['devices'] as { id?: string }[]) : [];
    return devices.some((d) => d.id === serial);
  }

  /**
   * Opens the phone's session once. `--no-test-ime` keeps the phone's real keyboard (agent-device would swap
   * in a hidden test keyboard on emulators), so keyboard-covers-the-field bugs stay visible.
   */
  private ensureSession(serial: string, app?: string): Promise<void> {
    if (this.sessionApp.has(serial) && (app === undefined || this.sessionApp.get(serial) === app)) return Promise.resolve();
    const key = `${serial}\u0000${app ?? ''}`;
    let p = this.opening.get(key);
    if (!p) {
      p = (async () => {
        await this.run(['open', ...(app ? [app] : []), '--no-test-ime', ...this.target(serial)], { timeoutMs: 180_000 });
        this.sessionApp.set(serial, app ?? this.sessionApp.get(serial));
      })().finally(() => this.opening.delete(key));
      this.opening.set(key, p);
    }
    return p;
  }

  /**
   * Runs one command in the phone's session. A session that agent-device dropped (daemon restarted, phone
   * reconnected) is reopened and the command sent once more: SESSION_NOT_FOUND is refused before any input.
   */
  private async call(serial: string, cmd: string[], opts: { text?: string; timeoutMs?: number } = {}): Promise<Record<string, unknown>> {
    const args = (): string[] => [...cmd, ...this.target(serial), ...(opts.text !== undefined ? ['--', opts.text] : [])];
    await this.ensureSession(serial);
    try {
      return await this.run(args(), { timeoutMs: opts.timeoutMs });
    } catch (e) {
      if (errCode(e) !== 'SESSION_NOT_FOUND') throw e;
      this.sessionApp.delete(serial);
      await this.ensureSession(serial);
      return this.run(args(), { timeoutMs: opts.timeoutMs });
    }
  }

  /** Full tree (`--raw`: reported bounds, covered nodes kept, as uiautomator lists them) with agent-device refs. */
  async uiTree(serial: string): Promise<UiNode> {
    const data = await this.call(serial, ['snapshot', '--raw', '--force-full'], { timeoutMs: 60_000 });
    return parseAgentDeviceSnapshot(data as AgentDeviceSnapshot);
  }

  async screenshot(serial: string): Promise<Buffer> {
    const path = join(this.tmp(), `mobpilot-shot-${randomUUID()}.png`);
    try {
      const data = await this.call(serial, ['screenshot', path], { timeoutMs: 60_000 });
      return await readFile(typeof data['path'] === 'string' ? data['path'] : path);
    } finally {
      await rm(path, { force: true }).catch(() => undefined);
    }
  }

  async tap(serial: string, x: number, y: number): Promise<void> {
    await this.call(serial, ['press', String(Math.round(x)), String(Math.round(y))]);
  }

  /** A timed drag like `adb input swipe` (agent-device's `swipe` is a fling with no duration). */
  async swipe(serial: string, from: Point, to: Point, durationMs = 300): Promise<void> {
    const r = (n: number): string => String(Math.round(n));
    await this.call(serial, ['gesture', 'pan', r(from.x), r(from.y), r(to.x - from.x), r(to.y - from.y), r(durationMs)]);
  }

  async longPress(serial: string, x: number, y: number, durationMs = 2000): Promise<void> {
    await this.call(serial, ['longpress', String(Math.round(x)), String(Math.round(y)), String(Math.round(durationMs))]);
  }

  /** Types into the focused field; each new line is a Return, as with adb. */
  async inputText(serial: string, text: string): Promise<void> {
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (lines[i]) await this.call(serial, ['type'], { text: lines[i] });
      if (i < lines.length - 1) await this.call(serial, ['keyboard', 'enter']);
    }
  }

  /** Presses a key agent-device supports; false when it has no command for it (the caller uses adb). */
  async pressKey(serial: string, key: KeyCode): Promise<boolean> {
    const cmd = KEY_COMMANDS[key];
    if (!cmd) return false;
    await this.call(serial, cmd);
    return true;
  }

  async launchApp(serial: string, pkg: string): Promise<void> {
    await this.run(['open', pkg, '--relaunch', '--no-test-ime', ...this.target(serial)], { timeoutMs: 180_000 });
    this.sessionApp.set(serial, pkg);
  }

  async killApp(serial: string, pkg: string): Promise<void> {
    await this.call(serial, ['close', pkg], { timeoutMs: 60_000 });
  }

  async installApp(serial: string, path: string): Promise<void> {
    // A positional value: one starting with "-" would be read as a flag. Host paths are absolute anyway.
    if (path.startsWith('-')) throw new BadRequestError(`Not an app file path: ${path}`);
    await this.call(serial, ['install', path], { timeoutMs: 480_000 });
  }

  async uninstallApp(serial: string, pkg: string): Promise<void> {
    await this.call(serial, ['uninstall', pkg], { timeoutMs: 480_000 });
  }

  /** Frame health and memory of an app; the session is moved to that app first (it is not relaunched). */
  async perf(serial: string, pkg: string): Promise<AgentDevicePerf> {
    await this.ensureSession(serial, pkg);
    const out: AgentDevicePerf = { unavailable: {} };
    try {
      out.frames = pick<AgentDevicePerf['frames']>(await this.call(serial, ['perf', 'frames']), ['totalFrameCount', 'droppedFrameCount', 'droppedFramePercent', 'sampleWindowMs', 'refreshRateHz']);
    } catch (e) { out.unavailable.frames = (e as Error).message; }
    try {
      out.memory = pick<AgentDevicePerf['memory']>(await this.call(serial, ['perf', 'memory', 'sample']), ['totalPssKb', 'totalRssKb', 'topConsumers']);
    } catch (e) { out.unavailable.memory = (e as Error).message; }
    return out;
  }

  /** Ends MobPilot's session on a phone (frees it for an Appium run, which needs UiAutomation to itself). */
  async release(serial: string): Promise<void> {
    if (!this.sessionApp.has(serial)) return;
    this.sessionApp.delete(serial);
    await this.run(['close', ...this.target(serial)], { timeoutMs: 60_000 }).catch(() => undefined);
  }

  async releaseAll(): Promise<void> {
    await Promise.all([...this.sessionApp.keys()].map((s) => this.release(s)));
  }
}

/** The named numeric/array fields, found at the top level or one object down (agent-device nests some results). */
function pick<T>(data: Record<string, unknown>, keys: string[]): T {
  const out: Record<string, unknown> = {};
  const sources = [data, ...Object.values(data).filter((v): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v))];
  for (const k of keys) {
    const src = sources.find((s) => s[k] !== undefined);
    if (src) out[k] = src[k];
  }
  return out as T;
}
