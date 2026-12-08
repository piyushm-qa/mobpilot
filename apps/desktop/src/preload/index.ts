import { contextBridge, ipcRenderer } from 'electron';

interface Config {
  apiBase: string;
  token: string;
  serverError: string | null;
  version: string;
  platform: string;
}

const config = ipcRenderer.sendSync('mobpilot:config') as Config;

const api = {
  ...config,
  chooseDirectory: (title: string): Promise<string | null> => ipcRenderer.invoke('mobpilot:choose-dir', title),
  chooseFile: (title: string, extensions: string[] = []): Promise<string | null> => ipcRenderer.invoke('mobpilot:choose-file', title, extensions),
  showItemInFolder: (path: string): Promise<void> => ipcRenderer.invoke('mobpilot:show-item', path),
  openPath: (path: string): Promise<string> => ipcRenderer.invoke('mobpilot:open-path', path),
  openExternal: (url: string): Promise<void> => ipcRenderer.invoke('mobpilot:open-external', url),
  openTrace: (path: string): Promise<void> => ipcRenderer.invoke('mobpilot:open-trace', path),
  /** Keeps the window's title bar and native menus on the app's theme. */
  setNativeTheme: (source: 'light' | 'dark' | 'system'): void => ipcRenderer.send('mobpilot:theme', source),
};

export type MobpilotBridge = typeof api;

contextBridge.exposeInMainWorld('mobpilot', api);
