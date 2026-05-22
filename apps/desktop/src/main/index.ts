import { join } from 'node:path';
import { app, BrowserWindow } from 'electron';
import { DeviceEngine } from '@mobpilot/core-engine';
import { registerIpc } from './ipc';

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    title: 'MobPilot',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      // required: the preload reaches Node built-ins (child_process) via @mobpilot/core-engine
      sandbox: false,
    },
  });

  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'));
  }
}

void app.whenReady().then(() => {
  registerIpc(new DeviceEngine());
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
