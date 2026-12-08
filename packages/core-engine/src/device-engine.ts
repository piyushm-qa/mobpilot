import type { AppInfo, Avd, Device, DeviceDetail, KeyCode, Point, UiNode } from '@mobpilot/shared';
import type { LogLine, LogFilter, MetricSample } from '@mobpilot/shared';
import { listAvds as listInstalledAvds, startEmulator as spawnEmulator } from './avd';
import { AdbClient } from './adb/client';
import { type LineStreamer, spawnLines } from './adb/stream';
import { parseDevices } from './parse/devices';
import { parseGetprop, parseWmSize, parseWmDensity } from './parse/props';
import { parseUiTree } from './parse/ui-tree';
import { KEYCODES, escapeInputText } from './parse/input';
import { parseLogLine, matchesFilter } from './parse/logcat';
import { parseCpuTotal, parseBattery, parseMeminfoTotal } from './parse/metrics';
import { delay } from './util';
import { ScreenRecorder } from './recorder';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { sdkTool } from './sdk';
import { BadRequestError, assertAvdName, assertPackageName, assertPermissionName, assertSerial } from './validate';
import { parsePermissions, type AppPermission } from './parse/permissions';
import type { IosEngine } from './ios/ios-engine';
import type { WdaAlert } from './ios/wda';

const ON_IPHONE = (what: string): BadRequestError => new BadRequestError(`${what} is not available on an iPhone.`);

/**
 * Every connected phone behind one API. Android goes through adb; an iPhone (when an IosEngine is
 * given) through go-ios and WebDriverAgent. Callers pass the device id and don't need to know which.
 */
export class DeviceEngine {
  readonly recorder: ScreenRecorder;

  constructor(
    private readonly adb: AdbClient = new AdbClient(),
    private readonly streamer: LineStreamer = spawnLines,
    readonly ios?: IosEngine,
  ) {
    this.recorder = new ScreenRecorder(adb);
  }

  /** True when the id is a connected (or UDID-shaped) iPhone. */
  isIos(id: string): boolean {
    return !!this.ios?.isIos(id);
  }

  private iphone(id: string): IosEngine | undefined {
    return this.ios?.isIos(id) ? this.ios : undefined;
  }

  /**
   * Turns Android's "Show taps" developer setting on/off so every touch —
   * agent, Appium script or user — is visible on the screen, mirror and
   * recordings. Returns the previous value so callers can restore it.
   */
  async setShowTouches(id: string, on: boolean): Promise<boolean> {
    // iOS has no "show taps" setting a tool may change; the action overlay still marks each touch.
    if (this.iphone(id)) return false;
    const prev = (await this.adb.shell(id, ['settings', 'get', 'system', 'show_touches']).catch(() => '0')).trim() === '1';
    if (prev !== on) await this.adb.shell(id, ['settings', 'put', 'system', 'show_touches', on ? '1' : '0']);
    return prev;
  }

  async listDevices(): Promise<Device[]> {
    const [android, ios] = await Promise.allSettled([
      this.adb.run(['devices', '-l']).then(parseDevices),
      this.ios ? this.ios.listDevices() : Promise.resolve([] as Device[]),
    ]);
    const iphones = ios.status === 'fulfilled' ? ios.value : [];
    // Without adb (an iPhone-only set-up) the iPhones still show; with neither, adb's error explains.
    if (android.status === 'rejected') {
      if (iphones.length) return iphones;
      throw android.reason;
    }
    return [...android.value, ...iphones];
  }

  /** `screen: true` makes an iPhone start WebDriverAgent to report its screen size (Android always has it). */
  async getDevice(id: string, opts: { screen?: boolean } = {}): Promise<DeviceDetail> {
    const ios = this.iphone(id);
    if (ios) return ios.getDevice(id, opts);
    const listed = (await this.listDevices().catch(() => [])).find((d) => d.id === id);
    const props = parseGetprop(await this.adb.shell(id, ['getprop']));
    const size = parseWmSize(await this.adb.shell(id, ['wm', 'size']));
    const density = parseWmDensity(await this.adb.shell(id, ['wm', 'density']));
    const model = props.get('ro.product.model') ?? id;
    return {
      id,
      name: model,
      platform: 'android',
      state: listed?.state ?? 'device',
      isEmulator: id.startsWith('emulator-'),
      model,
      manufacturer: props.get('ro.product.manufacturer') ?? 'unknown',
      androidVersion: props.get('ro.build.version.release') ?? 'unknown',
      apiLevel: Number(props.get('ro.build.version.sdk') ?? 0),
      screen: { width: size.width, height: size.height, density },
    };
  }

  async screenshot(id: string): Promise<Buffer> {
    const ios = this.iphone(id);
    if (ios) return ios.screenshot(id);
    return this.adb.shellRaw(id, ['screencap', '-p']);
  }

  /** Raw UI hierarchy XML from uiautomator. */
  async uiXml(id: string): Promise<string> {
    const ios = this.iphone(id);
    if (ios) return ios.uiXml(id);
    return this.adb.shell(id, ['uiautomator', 'dump', '/dev/tty']);
  }

  async uiTree(id: string): Promise<UiNode> {
    const ios = this.iphone(id);
    if (ios) return ios.uiTree(id);
    return parseUiTree(await this.uiXml(id));
  }

  /** Package + activity currently in the foreground, when it can be determined. */
  async currentActivity(id: string): Promise<{ packageName: string; activity: string } | null> {
    const ios = this.iphone(id);
    if (ios) return ios.currentActivity(id);
    const out = await this.adb.shell(id, ['dumpsys', 'activity', 'activities']);
    const m = /(?:mResumedActivity|topResumedActivity|ResumedActivity)[^{]*\{[^ ]+ [^ ]+ ([\w.]+)\/([\w.$]+)/.exec(out);
    return m ? { packageName: m[1]!, activity: m[2]! } : null;
  }

  async tap(id: string, x: number, y: number): Promise<void> {
    const ios = this.iphone(id);
    if (ios) return ios.tap(id, x, y);
    await this.adb.shell(id, ['input', 'tap', String(x), String(y)]);
  }

  async swipe(id: string, from: Point, to: Point, durationMs = 300): Promise<void> {
    const ios = this.iphone(id);
    if (ios) return ios.swipe(id, from, to, durationMs);
    await this.adb.shell(id, [
      'input', 'swipe',
      String(from.x), String(from.y), String(to.x), String(to.y),
      String(durationMs),
    ]);
  }

  /**
   * Types text. A newline would end the device-side shell command and start a
   * new one, so lines are typed separately with ENTER pressed between them.
   */
  async inputText(id: string, text: string): Promise<void> {
    const ios = this.iphone(id);
    if (ios) return ios.inputText(id, text);
    const lines = text.replace(/\0/g, '').split(/\r\n|\r|\n/);
    for (let i = 0; i < lines.length; i++) {
      if (i > 0) await this.pressKey(id, 'ENTER');
      if (lines[i]) await this.adb.shell(id, ['input', 'text', escapeInputText(lines[i]!)]);
    }
  }

  /** Press and hold at a point (adb has no long-press command: a swipe that doesn't move). Resolves when released. */
  async longPress(id: string, x: number, y: number, durationMs = 2000): Promise<void> {
    const ios = this.iphone(id);
    if (ios) return ios.longPress(id, x, y, durationMs);
    const ms = Math.max(300, Math.min(10_000, Math.round(durationMs)));
    await this.adb.shell(id, ['input', 'swipe', String(Math.round(x)), String(Math.round(y)), String(Math.round(x)), String(Math.round(y)), String(ms)]);
  }

  /** The app's permissions with their current grant state. */
  async permissions(id: string, pkg: string): Promise<AppPermission[]> {
    if (this.iphone(id)) throw new BadRequestError('An iPhone asks for each permission with a pop-up the first time the app needs it; there is no list to read. Use handle_alert to answer the pop-up.');
    return parsePermissions(await this.packageDump(id, pkg));
  }

  /** Grants or revokes a runtime permission. Android stops the app when a permission is revoked. */
  async setPermission(id: string, pkg: string, permission: string, grant: boolean): Promise<void> {
    if (this.iphone(id)) throw new BadRequestError('Permissions on an iPhone can only be changed in its Settings app (Settings → the app). Answer the pop-up with handle_alert, or change it in Settings on the phone.');
    await this.adb.shell(id, ['pm', grant ? 'grant' : 'revoke', assertPackageName(pkg), assertPermissionName(permission)]);
  }

  async pressKey(id: string, key: KeyCode): Promise<void> {
    const ios = this.iphone(id);
    if (ios) return ios.pressKey(id, key);
    await this.adb.shell(id, ['input', 'keyevent', String(KEYCODES[key])]);
  }

  /** Installed packages; user-installed apps first and flagged `system: false`. */
  async listApps(id: string): Promise<AppInfo[]> {
    const ios = this.iphone(id);
    if (ios) return ios.listApps(id);
    const parse = (out: string): string[] => out
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.startsWith('package:'))
      .map((l) => l.slice('package:'.length));
    const [all, user] = await Promise.all([
      this.adb.shell(id, ['pm', 'list', 'packages']),
      this.adb.shell(id, ['pm', 'list', 'packages', '-3']).catch(() => ''),
    ]);
    const third = new Set(parse(user));
    return parse(all)
      .map((packageName) => ({ packageName, system: !third.has(packageName) }))
      .sort((a, b) => Number(a.system) - Number(b.system) || a.packageName.localeCompare(b.packageName));
  }

  /**
   * Copies an installed app's APKs (base + splits) into `dir`, for the build audit.
   * Uses its own generous timeout: a 100 MB pull over wireless adb takes minutes.
   */
  async pullPackage(id: string, pkg: string, dir: string): Promise<string[]> {
    if (this.iphone(id)) throw new BadRequestError('iOS does not let any tool copy an installed app off the iPhone. Audit the .ipa file instead (ask the developer for an ad-hoc or development build).');
    assertSerial(id);
    assertPackageName(pkg);
    const out = await this.adb.shell(id, ['pm', 'path', pkg]);
    const remote = out.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('package:')).map((l) => l.slice(8));
    if (!remote.length) throw new Error(`${pkg} is not installed on this device`);
    const local: string[] = [];
    for (const r of remote) {
      const dest = join(dir, r.split('/').pop() ?? `part${local.length}.apk`);
      await new Promise<void>((resolve, reject) => {
        execFile(sdkTool('adb'), ['-s', id, 'pull', r, dest], { timeout: 15 * 60_000, windowsHide: true }, (err, _o, stderr) =>
          (err ? reject(new Error(`adb pull failed: ${String(stderr).trim() || err.message}`)) : resolve()));
      });
      local.push(dest);
    }
    return local;
  }

  /** `dumpsys package <pkg>` (permission grants, versions, install info). */
  async packageDump(id: string, pkg: string): Promise<string> {
    if (this.iphone(id)) throw ON_IPHONE('Package details');
    return this.adb.shell(id, ['dumpsys', 'package', assertPackageName(pkg)]);
  }

  /** Installs an .apk on Android or an .ipa on an iPhone. */
  async installApp(id: string, apkPath: string): Promise<void> {
    const ios = this.iphone(id);
    if (ios) return ios.installApp(id, apkPath);
    await this.adb.run(['-s', id, 'install', '-r', apkPath]);
  }

  async uninstallApp(id: string, pkg: string): Promise<void> {
    const ios = this.iphone(id);
    if (ios) return ios.uninstallApp(id, pkg);
    await this.adb.run(['-s', id, 'uninstall', assertPackageName(pkg)]);
  }

  async launchApp(id: string, pkg: string): Promise<void> {
    const ios = this.iphone(id);
    if (ios) return ios.launchApp(id, pkg);
    await this.adb.shell(id, [
      'monkey', '-p', assertPackageName(pkg), '-c', 'android.intent.category.LAUNCHER', '1',
    ]);
  }

  async killApp(id: string, pkg: string): Promise<void> {
    const ios = this.iphone(id);
    if (ios) return ios.killApp(id, pkg);
    await this.adb.shell(id, ['am', 'force-stop', assertPackageName(pkg)]);
  }

  listAvds(): Promise<Avd[]> {
    return listInstalledAvds();
  }

  startEmulator(name: string): void {
    spawnEmulator(assertAvdName(name));
  }

  /** The system pop-up on an iPhone's screen (permission request, alert). Android pop-ups are ordinary screen elements. */
  async alert(id: string): Promise<WdaAlert | null> {
    const ios = this.iphone(id);
    if (!ios) throw new BadRequestError('On Android a permission pop-up is an ordinary screen element: read it with get_ui_tree and tap its button.');
    return ios.alert(id);
  }

  /** Taps a button of the iPhone's system pop-up: `button` by its label, else Allow/OK (accept) or Don't Allow/Cancel. */
  async answerAlert(id: string, accept: boolean, button?: string): Promise<void> {
    const ios = this.iphone(id);
    if (!ios) throw new BadRequestError('On Android a permission pop-up is an ordinary screen element: tap its button.');
    await ios.answerAlert(id, accept, button);
  }

  async forwardPort(id: string, localPort: number, remotePort: number): Promise<void> {
    await this.adb.run(['-s', id, 'forward', `tcp:${localPort}`, `tcp:${remotePort}`]);
  }

  async reversePort(id: string, localPort: number, remotePort: number): Promise<void> {
    await this.adb.run(['-s', id, 'reverse', `tcp:${localPort}`, `tcp:${remotePort}`]);
  }

  async stopEmulator(id: string): Promise<void> {
    await this.adb.run(['-s', id, 'emu', 'kill']);
  }

  /** The last `lines` logcat lines (non-streaming), filtered. */
  async recentLogs(id: string, lines = 300, filter: LogFilter = {}): Promise<LogLine[]> {
    const ios = this.iphone(id);
    if (ios) return ios.recentLogs(id, lines, filter);
    const out = await this.adb.run(['-s', id, 'logcat', '-d', '-v', 'threadtime', '-t', String(lines)]);
    return out.split('\n').map(parseLogLine).filter((l): l is LogLine => l !== null && matchesFilter(l, filter));
  }

  async clearLogs(id: string): Promise<void> {
    const ios = this.iphone(id);
    if (ios) return ios.clearLogs(id);
    await this.adb.run(['-s', id, 'logcat', '-c']);
  }

  async *streamLogcat(id: string, filter: LogFilter = {}): AsyncGenerator<LogLine> {
    const ios = this.iphone(id);
    if (ios) { yield* ios.streamLogs(id, filter); return; }
    const source = this.streamer(['-s', assertSerial(id), 'logcat', '-v', 'threadtime']);
    for await (const raw of source) {
      const line = parseLogLine(raw);
      if (line && matchesFilter(line, filter)) yield line;
    }
  }

  async sampleMetrics(id: string, pkg?: string): Promise<MetricSample> {
    if (this.iphone(id)) throw ON_IPHONE('CPU and battery sampling');
    const [cpuOut, batteryOut, memOut] = await Promise.all([
      this.adb.shell(id, ['dumpsys', 'cpuinfo']),
      this.adb.shell(id, ['dumpsys', 'battery']),
      pkg ? this.adb.shell(id, ['dumpsys', 'meminfo', pkg]) : Promise.resolve(''),
    ]);
    const battery = parseBattery(batteryOut);
    // memoryMb is null when no package is given, or when the process is not
    // running / the dumpsys output is unrecognised.
    const memoryMb = pkg ? parseMeminfoTotal(memOut) : null;
    return {
      timestamp: new Date().toISOString(),
      cpuPercent: parseCpuTotal(cpuOut),
      memoryMb,
      batteryLevel: battery.level,
      batteryTemperature: battery.temperature,
    };
  }

  async *streamMetrics(
    id: string,
    pkg?: string,
    intervalMs = 1000,
  ): AsyncGenerator<MetricSample> {
    while (true) {
      yield await this.sampleMetrics(id, pkg);
      await delay(intervalMs);
    }
  }
}
