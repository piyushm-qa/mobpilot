import type { MobpilotApi } from '../../preload';

declare global {
  interface Window {
    mobpilot: MobpilotApi;
  }
}

export {};
