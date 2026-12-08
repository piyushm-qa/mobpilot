import type { ChildProcess } from 'node:child_process';
import { iphoneByType, type AppInfo, type Device, type DeviceDetail, type DeviceState, type KeyCode, type LogFilter, type LogLine, type Point, type UiNode } from '@mobpilot/shared';
import { BadRequestError, assertBundleId, assertUdid, isUdid } from '../validate';
import { matchesFilter } from '../parse/logcat';
import { delay } from '../util';
import { execGoIos, friendly, goIosErrorText, parseGoIosJson, spawnGoIos, type GoIosRunner, type GoIosSpawner } from './goios';
import { readFile } from 'node:fs/promises';
import { parseProvisioningProfile, profileProblem, wdaBundleIdFor, type ProvisioningProfile } from './profile';
import { parseIosSource } from './source';
import { parseSyslogLine } from './syslog';
import { Usbmux, usbmuxFetch } from './usbmux';
import { WdaClient, type WdaAlert } from './wda';

/** Appium's WebDriverAgent as published; go-ios uses this bundle ID when none is given. */
export const DEFAULT_WDA_BUNDLE_ID = 'com.facebook.WebDriverAgentRunner.xctrunner';
const WDA_DEVICE_PORT = 8100;
const WDA_START_MS = 90_000;
/** The host part is never dialled: requests travel through Apple's USB service (usbmux.ts). */
const WDA_URL = `http://127.0.0.1:${WDA_DEVICE_PORT}`;
/** WebDriverAgent prints this line once its server is up. */
const WDA_SERVER_UP = 'ServerURLHere';
/** Up on the phone but not reachable over USB for this long: restart it on all its addresses. */
const LOOPBACK_GRACE_MS = 10_000;
const LOG_BUFFER = 2000;

export interface IosEngineOptions {
  run?: GoIosRunner;
  spawn?: GoIosSpawner;
  /** How requests reach a port on the phone. Default: a fresh connection through Apple's USB service per request. */
  wdaHttp?: (udid: string, devicePort: number) => typeof fetch;
  /** Bundle ID WebDriverAgent was signed with (app settings). */
  wdaBundleId?: () => string | undefined;
  /** How long to wait for WebDriverAgent to answer. */
  startTimeoutMs?: number;
  /** How long WebDriverAgent may be up on the phone without answering over USB before it is restarted on all its addresses. */
  loopbackGraceMs?: number;
}

/** What a running WebDriverAgent needs: its client, the processes behind it, and the screen's pixel scale. */
interface Agent {
  client: WdaClient;
  procs: ChildProcess[];
  /** Screenshot pixels per point. */
  scale: number;
  /** Screen size in points. */
  size: { width: number; height: number };
}

interface Info { name: string; productType: string; version: string; state: DeviceState }

/** The marketing name ("iPhone 18 Pro Max"); a model MobPilot doesn't know shows as "iPhone (iPhone20,1)". */
export function modelName(productType: string): string {
  const known = iphoneByType(productType);
  if (known) return known.name;
  if (productType.startsWith('iPad')) return `iPad (${productType})`;
  return productType ? `iPhone (${productType})` : 'iPhone';
}

/** Case-insensitive field lookup: go-ios prints lockdown keys as Apple names them (ProductVersion, Udid…). */
function field(o: Record<string, unknown>, ...names: string[]): string {
  for (const n of names) {
    const k = Object.keys(o).find((key) => key.toLowerCase() === n.toLowerCase());
    if (k && o[k] != null) return String(o[k]);
  }
  return '';
}

const majorVersion = (v: string): number => Number(v.split('.')[0]) || 0;

/**
 * iPhones over USB, without a Mac: go-ios for the device itself (list, install, launch, logs, the iOS 17+
 * tunnel) and WebDriverAgent on the phone for the screen (screenshots, element tree, taps, typing, system
 * pop-ups). MobPilot talks to WebDriverAgent through Apple's USB service, so no port opens on this computer.
 *
 * Every coordinate in and out is in screenshot pixels, like Android: the engine converts to the
 * points WebDriverAgent uses.
 */
export class IosEngine {
  private readonly run: GoIosRunner;
  private readonly spawn: GoIosSpawner;
  private readonly wdaHttp: (udid: string, devicePort: number) => typeof fetch;
  /** Phones where WebDriverAgent bound to the phone's loopback could not be reached over USB. */
  private readonly allInterfaces = new Set<string>();
  private readonly agents = new Map<string, Agent>();
  private readonly starting = new Map<string, Promise<Agent>>();
  private readonly info = new Map<string, Info>();
  private readonly infoTried = new Map<string, number>();
  private readonly logs = new Map<string, { proc: ChildProcess; lines: LogLine[] }>();
  private readonly known = new Set<string>();
  private tunnel: ChildProcess | undefined;

  constructor(private readonly opts: IosEngineOptions = {}) {
    this.run = opts.run ?? execGoIos;
    this.spawn = opts.spawn ?? spawnGoIos;
    const mux = new Usbmux();
    this.wdaHttp = opts.wdaHttp ?? ((udid, port) => usbmuxFetch(mux, udid, port));
  }

  /** True when the id is an iPhone: seen in the last device list, or shaped like a UDID. */
  isIos(id: string): boolean {
    return this.known.has(id) || isUdid(id);
  }

  // ─── Devices ──────────────────────────────────────────────────────────────

  async listDevices(): Promise<Device[]> {
    const out = await this.run(['list', '--details'], { timeoutMs: 15_000 });
    const doc = parseGoIosJson<{ deviceList?: unknown[] }>(out);
    const devices: Device[] = [];
    for (const entry of doc?.deviceList ?? []) {
      const o = typeof entry === 'string' ? { Udid: entry } : (entry as Record<string, unknown>);
      const udid = field(o, 'Udid', 'UniqueDeviceID', 'SerialNumber');
      if (!isUdid(udid)) continue;
      this.known.add(udid);
      const listed = { productType: field(o, 'ProductType'), version: field(o, 'ProductVersion') };
      const info = await this.deviceInfo(udid).catch(() => undefined);
      devices.push({
        id: udid,
        name: info?.name ?? modelName(listed.productType),
        platform: 'ios',
        state: info?.state ?? 'unauthorized',
        isEmulator: false,
      });
    }
    return devices;
  }

  /** Lockdown values; an iPhone that hasn't trusted this computer can't answer and shows as unauthorized. */
  private async deviceInfo(udid: string): Promise<Info> {
    const cached = this.info.get(udid);
    if (cached) return cached;
    // Retry an untrusted phone every 5 s, not on every 2 s device poll.
    const last = this.infoTried.get(udid) ?? 0;
    if (Date.now() - last < 5000) throw new Error('waiting for trust');
    this.infoTried.set(udid, Date.now());
    const o = parseGoIosJson<Record<string, unknown>>(await this.run(['info', `--udid=${assertUdid(udid)}`], { timeoutMs: 15_000 })) ?? {};
    const productType = field(o, 'ProductType');
    const info: Info = { name: modelName(productType), productType, version: field(o, 'ProductVersion'), state: 'device' };
    this.info.set(udid, info);
    return info;
  }

  /**
   * The phone's details. Its screen size is known only while WebDriverAgent runs: `screen: true` starts it
   * (and fails when it can't start); otherwise the size is 0 until something else started it, so that
   * opening the Devices page never launches the test runner on the phone.
   */
  async getDevice(id: string, opts: { screen?: boolean } = {}): Promise<DeviceDetail> {
    assertUdid(id);
    const info = await this.deviceInfo(id).catch((e: Error) => { throw new BadRequestError(friendly(e.message)); });
    const agent = opts.screen ? await this.agent(id) : this.agents.get(id);
    const scale = agent?.scale ?? 1;
    return {
      id,
      name: info.name,
      platform: 'ios',
      state: info.state,
      isEmulator: false,
      model: info.name,
      manufacturer: 'Apple',
      iosVersion: info.version,
      screen: agent
        ? { width: Math.round(agent.size.width * scale), height: Math.round(agent.size.height * scale), density: Math.round(scale * 160) }
        : { width: 0, height: 0, density: 0 },
    };
  }

  // ─── WebDriverAgent ───────────────────────────────────────────────────────

  /** The device's running WebDriverAgent, started on first use and restarted if it stopped. */
  private agent(udid: string): Promise<Agent> {
    assertUdid(udid);
    const running = this.agents.get(udid);
    if (running) return Promise.resolve(running);
    let p = this.starting.get(udid);
    if (!p) {
      p = this.startAgent(udid).finally(() => this.starting.delete(udid));
      this.starting.set(udid, p);
    }
    return p;
  }

  private async startAgent(udid: string): Promise<Agent> {
    const info = await this.deviceInfo(udid).catch((e: Error) => { throw new BadRequestError(friendly(e.message)); });
    if (majorVersion(info.version) >= 17) await this.ensureTunnel(udid);
    // The developer disk image carries the test services WebDriverAgent runs on. Already mounted = fine.
    await this.run(['image', 'auto', `--udid=${udid}`], { timeoutMs: 180_000 }).catch(() => undefined);
    const loopback = !this.allInterfaces.has(udid);
    const started = await this.launchAgent(udid, loopback);
    if (started !== 'unreachable') return started;
    // WebDriverAgent started but Apple's USB service could not reach it on the phone's loopback address.
    this.allInterfaces.add(udid);
    const again = await this.launchAgent(udid, false);
    if (again === 'unreachable') throw new BadRequestError(wdaStartError(undefined, false));
    return again;
  }

  /**
   * Starts WebDriverAgent and waits for it. With `loopback` it listens only on the phone's own loopback
   * address (USE_IP), so nobody on the phone's Wi-Fi can reach it. USB connections should still arrive;
   * 'unreachable' means they did not, and the caller starts it again without the restriction.
   */
  private async launchAgent(udid: string, loopback: boolean): Promise<Agent | 'unreachable'> {
    const bundle = this.opts.wdaBundleId?.()?.trim();
    const wdaArgs = ['runwda', `--udid=${udid}`];
    if (bundle && bundle !== DEFAULT_WDA_BUNDLE_ID) {
      assertBundleId(bundle);
      wdaArgs.push(`--bundleid=${bundle}`, `--testrunnerbundleid=${bundle}`, '--xctestconfig=WebDriverAgentRunner.xctest');
    }
    if (loopback) wdaArgs.push('--env=USE_IP=127.0.0.1');
    const procs: ChildProcess[] = [];
    const stderr: string[] = [];
    let serverUpAt = 0;
    const output = (d: Buffer, keep: boolean): void => {
      const text = d.toString('utf8');
      if (!serverUpAt && text.includes(WDA_SERVER_UP)) serverUpAt = Date.now();
      if (keep) { stderr.push(text); if (stderr.length > 200) stderr.shift(); }
    };
    const wda = this.spawn(wdaArgs);
    wda.stdout?.on('data', (d: Buffer) => output(d, false));
    wda.stderr?.on('data', (d: Buffer) => output(d, true));
    // Only the agent this process belongs to: a replaced WebDriverAgent may exit after its successor started.
    wda.once('exit', () => { if (this.agents.get(udid)?.procs.includes(wda)) this.dropAgent(udid); });
    procs.push(wda);

    const client = new WdaClient(WDA_URL, this.wdaHttp(udid, WDA_DEVICE_PORT));
    const deadline = Date.now() + (this.opts.startTimeoutMs ?? WDA_START_MS);
    let exited = false;
    wda.once('exit', () => { exited = true; });
    while (!(await client.ready())) {
      if (exited) throw new BadRequestError(wdaStartError(goIosErrorText(stderr.join('')), true));
      const unreachable = loopback && (serverUpAt ? Date.now() - serverUpAt > (this.opts.loopbackGraceMs ?? LOOPBACK_GRACE_MS) : Date.now() > deadline);
      if (unreachable || Date.now() > deadline) {
        for (const p of procs) p.kill();
        if (unreachable) return 'unreachable';
        throw new BadRequestError(wdaStartError(goIosErrorText(stderr.join('')), false));
      }
      await delay(500);
    }
    const size = await client.windowSize();
    const scale = await client.scale();
    const agent: Agent = { client, procs, scale, size };
    this.agents.set(udid, agent);
    return agent;
  }

  private dropAgent(udid: string): void {
    const a = this.agents.get(udid);
    if (!a) return;
    this.agents.delete(udid);
    for (const p of a.procs) if (p.exitCode === null) p.kill();
  }

  /** iOS 17+ answers developer requests only through a tunnel; the userspace one needs no admin rights or driver. */
  private async ensureTunnel(udid: string): Promise<void> {
    const listed = async (): Promise<boolean> => (await this.run(['tunnel', 'ls'], { timeoutMs: 10_000 }).catch(() => '')).includes(udid);
    if (await listed()) return;
    if (!this.tunnel || this.tunnel.exitCode !== null) {
      this.tunnel = this.spawn(['tunnel', 'start', '--userspace']);
      this.tunnel.once('exit', () => { this.tunnel = undefined; });
    }
    for (let i = 0; i < 40; i++) {
      if (await listed()) return;
      await delay(500);
    }
    throw new BadRequestError('Could not open the iOS 17 tunnel to the iPhone. Unlock it, keep it connected, and try again.');
  }

  // ─── Screen ───────────────────────────────────────────────────────────────

  async screenshot(id: string): Promise<Buffer> {
    return (await this.agent(id)).client.screenshot();
  }

  async uiXml(id: string): Promise<string> {
    return (await this.agent(id)).client.source();
  }

  async uiTree(id: string): Promise<UiNode> {
    const a = await this.agent(id);
    return parseIosSource(await a.client.source(), a.scale);
  }

  /** The app in front, in the shape Android reports it (the activity is not an iOS idea). */
  async currentActivity(id: string): Promise<{ packageName: string; activity: string } | null> {
    const app = await (await this.agent(id)).client.activeApp();
    return app ? { packageName: app.bundleId, activity: '' } : null;
  }

  private async pts(id: string, p: Point): Promise<{ a: Agent; p: Point }> {
    const a = await this.agent(id);
    return { a, p: { x: Math.round(p.x / a.scale), y: Math.round(p.y / a.scale) } };
  }

  async tap(id: string, x: number, y: number): Promise<void> {
    const { a, p } = await this.pts(id, { x, y });
    await a.client.tap(p);
  }

  async swipe(id: string, from: Point, to: Point, durationMs = 300): Promise<void> {
    const { a, p: f } = await this.pts(id, from);
    const t = { x: Math.round(to.x / a.scale), y: Math.round(to.y / a.scale) };
    await a.client.swipe(f, t, Math.max(50, Math.min(5000, durationMs)));
  }

  async longPress(id: string, x: number, y: number, durationMs = 2000): Promise<void> {
    const { a, p } = await this.pts(id, { x, y });
    await a.client.longPress(p, Math.max(300, Math.min(10_000, Math.round(durationMs))));
  }

  /** Types into the focused field; a newline presses Return. */
  async inputText(id: string, text: string): Promise<void> {
    await (await this.agent(id)).client.keys(text.replace(/\0/g, '').replace(/\r\n?/g, '\n'));
  }

  async pressKey(id: string, key: KeyCode): Promise<void> {
    const c = (await this.agent(id)).client;
    switch (key) {
      case 'HOME': return c.home();
      case 'VOLUME_UP': return c.pressButton('volumeUp');
      case 'VOLUME_DOWN': return c.pressButton('volumeDown');
      case 'POWER': return c.lock();
      case 'ENTER': return c.keys('\n');
      case 'DEL': return c.keys('\b');
      case 'TAB': return c.keys('\t');
      case 'BACK':
        throw new BadRequestError("An iPhone has no Back button. Tap the app's back arrow (usually top left), or swipe right from the left edge of the screen.");
      default:
        throw new BadRequestError(`The ${key} key does not exist on an iPhone.`);
    }
  }

  /** The system pop-up on screen (permission request, alert), or null. */
  async alert(id: string): Promise<WdaAlert | null> {
    return (await this.agent(id)).client.alert();
  }

  async answerAlert(id: string, accept: boolean, button?: string): Promise<void> {
    await (await this.agent(id)).client.answerAlert(accept, button);
  }

  // ─── Apps ─────────────────────────────────────────────────────────────────

  async listApps(id: string): Promise<AppInfo[]> {
    assertUdid(id);
    const parse = (out: string, system: boolean): AppInfo[] => {
      const list = parseGoIosJson<unknown[]>(out);
      if (Array.isArray(list)) {
        return list.map((o) => o as Record<string, unknown>).map((o) => ({
          packageName: field(o, 'CFBundleIdentifier'),
          name: field(o, 'CFBundleDisplayName', 'CFBundleName') || undefined,
          system: field(o, 'ApplicationType') ? field(o, 'ApplicationType') !== 'User' : system,
        })).filter((a) => a.packageName);
      }
      // `--list` style: "com.app.id Name 1.2.3" per line.
      return out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => ({ packageName: l.split(/\s+/)[0]!, system }));
    };
    const [user, system] = await Promise.all([
      this.run(['apps', `--udid=${id}`], { timeoutMs: 30_000 }).then((o) => parse(o, false)),
      this.run(['apps', '--system', `--udid=${id}`], { timeoutMs: 30_000 }).then((o) => parse(o, true)).catch(() => [] as AppInfo[]),
    ]);
    const seen = new Set(user.map((a) => a.packageName));
    return [...user, ...system.filter((a) => !seen.has(a.packageName)).map((a) => ({ ...a, system: true }))]
      .sort((a, b) => Number(a.system) - Number(b.system) || a.packageName.localeCompare(b.packageName));
  }

  /** Installs an .ipa (signed for this iPhone: development, ad-hoc or enterprise). */
  async installApp(id: string, ipaPath: string): Promise<void> {
    await this.run(['install', `--path=${ipaPath}`, `--udid=${assertUdid(id)}`], { timeoutMs: 15 * 60_000 });
  }

  async uninstallApp(id: string, bundleId: string): Promise<void> {
    await this.run(['uninstall', assertBundleId(bundleId), `--udid=${assertUdid(id)}`], { timeoutMs: 120_000 });
  }

  async launchApp(id: string, bundleId: string): Promise<void> {
    assertBundleId(bundleId);
    await (await this.agent(id)).client.launch(bundleId);
  }

  async killApp(id: string, bundleId: string): Promise<void> {
    assertBundleId(bundleId);
    await (await this.agent(id)).client.terminate(bundleId);
  }

  /**
   * Signs Appium's WebDriverAgent with the developer's certificate and profile and installs it on the
   * iPhone (go-ios downloads WebDriverAgent the first time). Checks the profile first, so a missing
   * UDID or an expired profile is reported before anything is installed. Returns the bundle ID used.
   * The certificate password goes to go-ios only; nothing is stored.
   */
  async installWda(udid: string, files: { p12Path: string; profilePath: string; password?: string }, now = new Date()): Promise<{ bundleId: string; profile: ProvisioningProfile }> {
    assertUdid(udid);
    const profile = parseProvisioningProfile(await readFile(files.profilePath));
    const problem = profileProblem(profile, udid, now);
    if (problem) throw new BadRequestError(problem);
    const bundleId = assertBundleId(wdaBundleIdFor(profile, DEFAULT_WDA_BUNDLE_ID));
    // go-ios 1.3.2 reads the certificate password from --p12password only: it ignores P12_PASSWORD when
    // signing, so a password given that way is never used and every install fails. The flag is visible to
    // this Windows user and administrators while go-ios runs (and to any tool that records command lines),
    // so it is added only when there is a password, and never logged or sent back.
    const args = ['ui', 'install', 'wda', `--p12file=${files.p12Path}`, `--profile=${files.profilePath}`, `--bundleid=${bundleId}`, `--udid=${udid}`];
    if (files.password) args.push(`--p12password=${files.password}`);
    try {
      await this.run(args, { timeoutMs: 10 * 60_000 });
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e);
      const msg = files.password ? raw.split(files.password).join('…') : raw;
      throw new BadRequestError(wdaInstallError(msg, !!files.password));
    }
    this.dropAgent(udid);
    return { bundleId, profile };
  }

  // ─── Logs ─────────────────────────────────────────────────────────────────

  /**
   * The iPhone's log has no history to read back, unlike logcat: MobPilot keeps the last lines from
   * the moment it first asked, and returns what it has.
   */
  async recentLogs(id: string, lines = 300, filter: LogFilter = {}): Promise<LogLine[]> {
    const buf = this.collect(id);
    if (buf.length === 0) await delay(1500);
    return buf.filter((l) => matchesFilter(l, filter)).slice(-lines);
  }

  clearLogs(id: string): void {
    this.collect(id).length = 0;
  }

  private collect(id: string): LogLine[] {
    assertUdid(id);
    const have = this.logs.get(id);
    if (have && have.proc.exitCode === null) return have.lines;
    const lines: LogLine[] = have?.lines ?? [];
    const proc = this.spawn(['syslog', `--udid=${id}`]);
    let rest = '';
    proc.stdout?.on('data', (d: Buffer) => {
      const text = rest + d.toString('utf8');
      const parts = text.split(/\r?\n/);
      rest = parts.pop() ?? '';
      for (const raw of parts) {
        const l = parseSyslogLine(raw);
        if (l) { lines.push(l); if (lines.length > LOG_BUFFER) lines.splice(0, lines.length - LOG_BUFFER); }
      }
    });
    this.logs.set(id, { proc, lines });
    return lines;
  }

  async *streamLogs(id: string, filter: LogFilter = {}): AsyncGenerator<LogLine> {
    const proc = this.spawn(['syslog', `--udid=${assertUdid(id)}`]);
    const queue: LogLine[] = [];
    let wake: (() => void) | undefined;
    let done = false;
    let rest = '';
    proc.stdout?.on('data', (d: Buffer) => {
      const parts = (rest + d.toString('utf8')).split(/\r?\n/);
      rest = parts.pop() ?? '';
      for (const raw of parts) {
        const l = parseSyslogLine(raw);
        if (l && matchesFilter(l, filter)) queue.push(l);
      }
      wake?.();
    });
    proc.once('exit', () => { done = true; wake?.(); });
    try {
      while (true) {
        while (queue.length) yield queue.shift()!;
        if (done) return;
        await new Promise<void>((r) => { wake = r; });
        wake = undefined;
      }
    } finally {
      if (proc.exitCode === null) proc.kill();
    }
  }

  /** Stops every WebDriverAgent, port forward, log reader and the tunnel MobPilot started. */
  stopAll(): void {
    for (const udid of [...this.agents.keys()]) this.dropAgent(udid);
    for (const { proc } of this.logs.values()) if (proc.exitCode === null) proc.kill();
    this.logs.clear();
    if (this.tunnel && this.tunnel.exitCode === null) this.tunnel.kill();
  }
}

function wdaStartError(goIos: string | undefined, exited: boolean): string {
  const detail = goIos ?? '';
  if (/not installed|no app with bundle|ApplicationLookup|could not find|bundle ?id/i.test(detail)) {
    return 'WebDriverAgent is not installed on this iPhone. Install it in Settings → iPhone (it needs your Apple developer certificate and a profile that includes this iPhone).';
  }
  if (/untrusted|not trusted|profile|0xe8008012|0xe800801c|invalid code signature/i.test(detail)) {
    return 'The iPhone does not trust the WebDriverAgent signature yet. On the iPhone open Settings → General → VPN & Device Management, tap your developer certificate and tap Trust.';
  }
  if (detail) return `WebDriverAgent did not start: ${friendly(detail)}`;
  return exited
    ? 'WebDriverAgent stopped as soon as it started. Unlock the iPhone, keep it unlocked, and try again.'
    : 'WebDriverAgent did not answer within 90 seconds. Unlock the iPhone and try again.';
}

/** What a failed WebDriverAgent install means for the user. Only go-ios's own wrong-password errors say the
 * password is wrong; any other certificate problem is shown as go-ios gave it. */
export function wdaInstallError(msg: string, hadPassword: boolean): string {
  if (/decryption password incorrect|mac verify|incorrect password/i.test(msg)) {
    return hadPassword
      ? 'The certificate password is wrong. Type the password the developer set when they exported the .p12.'
      : 'This certificate has a password. Type the password the developer set when they exported the .p12.';
  }
  return `WebDriverAgent was not installed: ${msg}`;
}
