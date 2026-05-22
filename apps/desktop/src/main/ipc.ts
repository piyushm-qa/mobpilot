import { ipcMain } from 'electron';
import { DeviceEngine } from '@mobpilot/core-engine';

export function registerIpc(engine: DeviceEngine): void {
  ipcMain.handle('devices:list', () => engine.listDevices());
  ipcMain.handle('devices:get', (_e, id: string) => engine.getDevice(id));
  ipcMain.handle('devices:screenshot', async (_e, id: string) =>
    (await engine.screenshot(id)).toString('base64'),
  );
  ipcMain.handle('devices:startBridge', (_e, id: string) => engine.startBridge(id));
  ipcMain.handle('devices:stopBridge', (_e, id: string) => {
    engine.stopBridge(id);
    return engine.bridgeStatus(id);
  });
  ipcMain.handle('emulators:list', () => engine.listAvds());
  ipcMain.handle('emulators:start', (_e, name: string) => {
    engine.startEmulator(name);
  });
}
