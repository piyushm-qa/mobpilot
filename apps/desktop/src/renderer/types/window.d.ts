import type { MobpilotBridge } from '../../preload';

declare global {
  interface Window {
    mobpilot: MobpilotBridge;
  }
}

export {};
