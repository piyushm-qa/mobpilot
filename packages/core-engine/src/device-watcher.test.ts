import { describe, it, expect } from 'vitest';
import type { Device } from '@mobpilot/shared';
import { DeviceWatcher } from './device-watcher';
import { take } from './adb/test-utils';

function dev(id: string): Device {
  return { id, name: id, platform: 'android', state: 'device', isEmulator: true };
}

describe('DeviceWatcher', () => {
  it('emits connected for new devices and disconnected for vanished ones', async () => {
    const polls: Device[][] = [[dev('A')], [dev('A'), dev('B')], [dev('B')]];
    let i = 0;
    const listDevices = async (): Promise<Device[]> =>
      polls[Math.min(i++, polls.length - 1)]!;
    const watcher = new DeviceWatcher(listDevices, 5);
    const events = await take(watcher.watch(), 3);
    expect(events[0]).toMatchObject({ type: 'device.connected', deviceId: 'A' });
    expect(events[1]).toMatchObject({ type: 'device.connected', deviceId: 'B' });
    expect(events[2]).toMatchObject({ type: 'device.disconnected', deviceId: 'A' });
  });

  it('emits disconnect then connect when a device bounces between polls', async () => {
    const polls: Device[][] = [[dev('A')], [], [dev('A')]];
    let i = 0;
    const listDevices = async (): Promise<Device[]> =>
      polls[Math.min(i++, polls.length - 1)]!;
    const watcher = new DeviceWatcher(listDevices, 5);
    const events = await take(watcher.watch(), 3);
    expect(events[0]).toMatchObject({ type: 'device.connected', deviceId: 'A' });
    expect(events[1]).toMatchObject({ type: 'device.disconnected', deviceId: 'A' });
    expect(events[2]).toMatchObject({ type: 'device.connected', deviceId: 'A' });
  });
});
