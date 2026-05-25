import type { DeviceEngine } from '@mobpilot/core-engine';
import { DeviceWatcher } from '@mobpilot/core-engine';
import type { EventBus } from '@mobpilot/webhooks';

export interface FeederOptions {
  watchIntervalMs?: number;
}

/**
 * Runs a long-lived `DeviceWatcher` and republishes every event onto the bus.
 * Returns a stop function that cancels the watch loop.
 */
export function startDeviceFeeder(
  engine: DeviceEngine,
  bus: EventBus,
  opts: FeederOptions = {},
): () => void {
  let stopped = false;
  const watcher = new DeviceWatcher(() => engine.listDevices(), opts.watchIntervalMs);
  const iterator = watcher.watch();
  void (async () => {
    try {
      for await (const event of iterator) {
        if (stopped) break;
        bus.publish(event);
      }
    } catch {
      // Feeder errors (e.g., adb not available) are non-fatal; the bus stays
      // live for bridge events and subsequent feeder restarts.
    }
  })();
  return () => {
    stopped = true;
    void iterator.return?.(undefined);
  };
}
