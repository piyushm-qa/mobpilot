export type Platform = 'android';

export type DeviceState = 'device' | 'offline' | 'unauthorized';

export interface Device {
  id: string;            // adb serial
  name: string;
  platform: Platform;
  state: DeviceState;
  isEmulator: boolean;
}

export interface Screen {
  width: number;
  height: number;
  density: number;
}

export interface DeviceDetail extends Device {
  model: string;
  manufacturer: string;
  androidVersion: string;
  apiLevel: number;
  screen: Screen;
}

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface UiNode {
  text: string;
  resourceId: string;
  className: string;
  contentDesc: string;
  bounds: Bounds;
  clickable: boolean;
  enabled: boolean;
  focused: boolean;
  children: UiNode[];
}

export interface AppInfo {
  packageName: string;
}

export type KeyCode =
  | 'HOME' | 'BACK' | 'MENU' | 'POWER'
  | 'VOLUME_UP' | 'VOLUME_DOWN' | 'ENTER' | 'APP_SWITCH';

export interface BridgeStatus {
  deviceId: string;
  ready: boolean;
}

export interface Avd {
  name: string;
}
