import { contextBridge, ipcRenderer } from 'electron';
import type { AccessState, UpdateView } from '@mobpilot/shared';

export type { UpdateView };

interface Config {
  apiBase: string;
  token: string;
  serverError: string | null;
  version: string;
  platform: string;
  /** This build signs in to the office server. */
  signIn: boolean;
}

/** What the window knows about signing in: the state, never a token. Mirrors AccessView in main/access-controller.ts. */
export interface AccessView {
  state: AccessState;
  server: string;
  memoryOnly: boolean;
  computer?: string;
  graceUntil?: number;
}

/** A form's answer: done, or the message to show and the field it belongs to. */
export type FormResult = { ok: true } | { ok: false; message: string; field?: 'email' | 'password' | 'current' | 'next' };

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
  /** Signing in to the office server. The main process holds the tokens; the window sees the state. */
  access: {
    get: (): Promise<AccessView | null> => ipcRenderer.invoke('mobpilot:access:get'),
    signIn: (email: string, password: string): Promise<FormResult> => ipcRenderer.invoke('mobpilot:access:sign-in', email, password),
    forgotPassword: (email: string): Promise<FormResult> => ipcRenderer.invoke('mobpilot:access:forgot-password', email),
    changePassword: (current: string, next: string): Promise<FormResult> => ipcRenderer.invoke('mobpilot:access:change-password', current, next),
    signOut: (): Promise<void> => ipcRenderer.invoke('mobpilot:access:sign-out'),
    setServer: (url: string): Promise<FormResult> => ipcRenderer.invoke('mobpilot:access:set-server', url),
    /** Asks the server now ("Try again" on the locked screen). */
    check: (): Promise<AccessView | null> => ipcRenderer.invoke('mobpilot:access:check'),
    /** Called on every change; returns the unsubscribe. */
    onChange: (fn: (view: AccessView) => void): (() => void) => {
      const listener = (_e: unknown, view: AccessView): void => fn(view);
      ipcRenderer.on('mobpilot:access', listener);
      return () => { ipcRenderer.removeListener('mobpilot:access', listener); };
    },
  },
  /** Updates from the office server. The main process downloads and checks them; the window asks to install. */
  updates: {
    get: (): Promise<UpdateView | null> => ipcRenderer.invoke('mobpilot:update:get'),
    check: (): Promise<UpdateView | null> => ipcRenderer.invoke('mobpilot:update:check'),
    install: (): Promise<UpdateView | null> => ipcRenderer.invoke('mobpilot:update:install'),
    dismiss: (): Promise<void> => ipcRenderer.invoke('mobpilot:update:dismiss'),
    /** What installing would stop. */
    activity: (): Promise<{ agents: number; runs: number; recordings: number }> => ipcRenderer.invoke('mobpilot:update:activity'),
    onChange: (fn: (view: UpdateView) => void): (() => void) => {
      const listener = (_e: unknown, view: UpdateView): void => fn(view);
      ipcRenderer.on('mobpilot:update', listener);
      return () => { ipcRenderer.removeListener('mobpilot:update', listener); };
    },
  },
};

export type MobpilotBridge = typeof api;

contextBridge.exposeInMainWorld('mobpilot', api);
