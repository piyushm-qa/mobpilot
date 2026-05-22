import { create } from 'zustand';
import type { Avd, Device } from '@mobpilot/shared';

interface DevicesState {
  devices: Device[];
  emulators: Avd[];
  loading: boolean;
  screenshot: string | null;
  refresh: () => Promise<void>;
  takeScreenshot: (id: string) => Promise<void>;
  bootEmulator: (name: string) => Promise<void>;
}

export const useDevicesStore = create<DevicesState>((set) => ({
  devices: [],
  emulators: [],
  loading: false,
  screenshot: null,
  refresh: async () => {
    set({ loading: true });
    try {
      const [devices, emulators] = await Promise.all([
        window.mobpilot.listDevices(),
        window.mobpilot.listEmulators(),
      ]);
      set({ devices, emulators });
    } finally {
      set({ loading: false });
    }
  },
  takeScreenshot: async (id: string) => {
    const b64 = await window.mobpilot.screenshot(id);
    set({ screenshot: `data:image/png;base64,${b64}` });
  },
  bootEmulator: async (name: string) => {
    await window.mobpilot.startEmulator(name);
  },
}));
