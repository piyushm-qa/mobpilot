import type { AppInfo, Avd, BridgeStatus, Device, DeviceDetail, KeyCode, Point, UiNode } from '@mobpilot/shared';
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

export class DeviceEngine {
  private readonly bridges = new Map<string, boolean>();

  constructor(
    private readonly adb: AdbClient = new AdbClient(),
    private readonly streamer: LineStreamer = spawnLines,
  ) {}

  async listDevices(): Promise<Device[]> {
    return parseDevices(await this.adb.run(['devices', '-l']));
  }

  async getDevice(id: string): Promise<DeviceDetail> {
    const props = parseGetprop(await this.adb.shell(id, ['getprop']));
    const size = parseWmSize(await this.adb.shell(id, ['wm', 'size']));
    const density = parseWmDensity(await this.adb.shell(id, ['wm', 'density']));
    const model = props.get('ro.product.model') ?? id;
    return {
      id,
      name: model,
      platform: 'android',
      state: 'device',
      isEmulator: id.startsWith('emulator-'),
      model,
      manufacturer: props.get('ro.product.manufacturer') ?? 'unknown',
      androidVersion: props.get('ro.build.version.release') ?? 'unknown',
      apiLevel: Number(props.get('ro.build.version.sdk') ?? 0),
      screen: { width: size.width, height: size.height, density },
    };
  }

  async screenshot(id: string): Promise<Buffer> {
    return this.adb.shellRaw(id, ['screencap', '-p']);
  }

  async uiTree(id: string): Promise<UiNode> {
    const xml = await this.adb.shell(id, ['uiautomator', 'dump', '/dev/tty']);
    return parseUiTree(xml);
  }

  async tap(id: string, x: number, y: number): Promise<void> {
    await this.adb.shell(id, ['input', 'tap', String(x), String(y)]);
  }

  async swipe(id: string, from: Point, to: Point, durationMs = 300): Promise<void> {
    await this.adb.shell(id, [
      'input', 'swipe',
      String(from.x), String(from.y), String(to.x), String(to.y),
      String(durationMs),
    ]);
  }

  async inputText(id: string, text: string): Promise<void> {
    await this.adb.shell(id, ['input', 'text', escapeInputText(text)]);
  }

  async pressKey(id: string, key: KeyCode): Promise<void> {
    await this.adb.shell(id, ['input', 'keyevent', String(KEYCODES[key])]);
  }

  async listApps(id: string): Promise<AppInfo[]> {
    const out = await this.adb.shell(id, ['pm', 'list', 'packages']);
    return out
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.startsWith('package:'))
      .map((l) => ({ packageName: l.slice('package:'.length) }));
  }

  async installApp(id: string, apkPath: string): Promise<void> {
    await this.adb.run(['-s', id, 'install', '-r', apkPath]);
  }

  async uninstallApp(id: string, pkg: string): Promise<void> {
    await this.adb.run(['-s', id, 'uninstall', pkg]);
  }

  async launchApp(id: string, pkg: string): Promise<void> {
    await this.adb.shell(id, [
      'monkey', '-p', pkg, '-c', 'android.intent.category.LAUNCHER', '1',
    ]);
  }

  async killApp(id: string, pkg: string): Promise<void> {
    await this.adb.shell(id, ['am', 'force-stop', pkg]);
  }

  async startBridge(id: string): Promise<BridgeStatus> {
    await this.adb.shell(id, ['uiautomator', 'dump', '/dev/tty']);
    this.bridges.set(id, true);
    return { deviceId: id, ready: true };
  }

  stopBridge(id: string): void {
    this.bridges.delete(id);
  }

  bridgeStatus(id: string): BridgeStatus {
    return { deviceId: id, ready: this.bridges.get(id) ?? false };
  }

  listAvds(): Promise<Avd[]> {
    return listInstalledAvds();
  }

  startEmulator(name: string): void {
    spawnEmulator(name);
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

  async *streamLogcat(id: string, filter: LogFilter = {}): AsyncGenerator<LogLine> {
    const source = this.streamer(['-s', id, 'logcat', '-v', 'threadtime']);
    for await (const raw of source) {
      const line = parseLogLine(raw);
      if (line && matchesFilter(line, filter)) yield line;
    }
  }

  async sampleMetrics(id: string, pkg?: string): Promise<MetricSample> {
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
