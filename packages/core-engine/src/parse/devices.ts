import type { Device, DeviceState } from '@mobpilot/shared';

// Unrecognised adb states (recovery, sideload, connecting, …) are treated as offline.
function toState(raw: string): DeviceState {
  if (raw === 'device' || raw === 'offline' || raw === 'unauthorized') return raw;
  return 'offline';
}

export function parseDevices(stdout: string): Device[] {
  return stdout
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('List of devices'))
    .map((line): Device => {
      const [serial, state, ...rest] = line.split(/\s+/);
      const id = serial ?? '';
      const props = new Map<string, string>();
      for (const part of rest) {
        const idx = part.indexOf(':');
        if (idx > 0) props.set(part.slice(0, idx), part.slice(idx + 1));
      }
      return {
        id,
        name: props.get('model') ?? id,
        platform: 'android',
        state: toState(state ?? ''),
        isEmulator: id.startsWith('emulator-'),
      };
    });
}
