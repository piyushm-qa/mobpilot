import type { Device, DeviceEvent } from '@mobpilot/shared';
import { delay } from './util';

/** Polls a device list and emits connect/disconnect events on changes. */
export class DeviceWatcher {
  constructor(
    private readonly listDevices: () => Promise<Device[]>,
    private readonly intervalMs = 2000,
  ) {}

  async *watch(): AsyncGenerator<DeviceEvent> {
    let known = new Set<string>();
    while (true) {
      const current = new Set((await this.listDevices()).map((d) => d.id));
      for (const id of current) {
        if (!known.has(id)) yield this.event('device.connected', id);
      }
      for (const id of known) {
        if (!current.has(id)) yield this.event('device.disconnected', id);
      }
      known = current;
      await delay(this.intervalMs);
    }
  }

  private event(type: DeviceEvent['type'], deviceId: string): DeviceEvent {
    return { type, deviceId, timestamp: new Date().toISOString() };
  }
}
