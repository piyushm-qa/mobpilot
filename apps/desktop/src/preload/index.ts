import { contextBridge, ipcRenderer } from 'electron';
import type { Avd, BridgeStatus, DeviceDetail, Device } from '@mobpilot/shared';

const api = {
  listDevices: (): Promise<Device[]> => ipcRenderer.invoke('devices:list'),
  getDevice: (id: string): Promise<DeviceDetail> =>
    ipcRenderer.invoke('devices:get', id),
  screenshot: (id: string): Promise<string> =>
    ipcRenderer.invoke('devices:screenshot', id),
  startBridge: (id: string): Promise<BridgeStatus> =>
    ipcRenderer.invoke('devices:startBridge', id),
  stopBridge: (id: string): Promise<BridgeStatus> =>
    ipcRenderer.invoke('devices:stopBridge', id),
  listEmulators: (): Promise<Avd[]> => ipcRenderer.invoke('emulators:list'),
  startEmulator: (name: string): Promise<void> =>
    ipcRenderer.invoke('emulators:start', name),
  openAgentTerminal: (goal: string): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('agent:openTerminal', goal),
};

export type MobpilotApi = typeof api;

contextBridge.exposeInMainWorld('mobpilot', api);
