import { describe, it, expect } from 'vitest';
import { parseDevices } from './devices';

const OUT = `List of devices attached
emulator-5554          device product:sdk_gphone64 model:sdk_gphone64_x86_64 device:emu64x transport_id:1
ABCD1234XYZ            device product:panther model:Pixel_7 device:panther transport_id:2
99887766               unauthorized transport_id:3
`;

describe('parseDevices', () => {
  it('parses all device rows and skips the header', () => {
    expect(parseDevices(OUT)).toHaveLength(3);
  });

  it('flags emulators by serial prefix and reads the model name', () => {
    const emu = parseDevices(OUT)[0]!;
    expect(emu.id).toBe('emulator-5554');
    expect(emu.isEmulator).toBe(true);
    expect(emu.name).toBe('sdk_gphone64_x86_64');
    expect(emu.state).toBe('device');
  });

  it('handles devices with no model and reports the state', () => {
    const unauth = parseDevices(OUT)[2]!;
    expect(unauth.id).toBe('99887766');
    expect(unauth.isEmulator).toBe(false);
    expect(unauth.name).toBe('99887766');
    expect(unauth.state).toBe('unauthorized');
  });

  it('returns an empty list when no devices are attached', () => {
    expect(parseDevices('List of devices attached\n')).toEqual([]);
  });
});
