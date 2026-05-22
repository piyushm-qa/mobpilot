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

export type LogLevel = 'V' | 'D' | 'I' | 'W' | 'E' | 'F';

/** Ordinal severity for LogLevel — higher means more severe. */
export const LOG_LEVEL_ORDER: Record<LogLevel, number> = {
  V: 0, D: 1, I: 2, W: 3, E: 4, F: 5,
};

export interface LogLine {
  timestamp: string;   // "MM-DD HH:MM:SS.mmm" as adb emits it
  pid: number;
  tid: number;
  level: LogLevel;
  tag: string;
  message: string;
}

export interface LogFilter {
  level?: LogLevel;    // minimum severity to include
  tag?: string;        // substring match on tag
  process?: number;    // exact pid match
  message?: string;    // substring match on message
}

export interface MetricSample {
  timestamp: string;          // ISO-8601
  cpuPercent: number;         // total system CPU usage
  memoryMb: number | null;    // app PSS in MB; null when no package is given
  batteryLevel: number;       // 0–100
  batteryTemperature: number; // degrees Celsius
}

export type DeviceEventType = 'device.connected' | 'device.disconnected';

export interface DeviceEvent {
  type: DeviceEventType;
  timestamp: string;   // ISO-8601
  deviceId: string;
}

export type InputCommand =
  | { action: 'tap'; x: number; y: number }
  | { action: 'swipe'; from: Point; to: Point; durationMs?: number }
  | { action: 'text'; text: string }
  | { action: 'key'; key: KeyCode };

export * from './dsl';
