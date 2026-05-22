import type { Device, DeviceDetail, UiNode } from '@mobpilot/shared';
import { AdbClient } from './adb/client';
import { parseDevices } from './parse/devices';
import { parseGetprop, parseWmSize, parseWmDensity } from './parse/props';
import { parseUiTree } from './parse/ui-tree';

export class DeviceEngine {
  constructor(private readonly adb: AdbClient = new AdbClient()) {}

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
}
