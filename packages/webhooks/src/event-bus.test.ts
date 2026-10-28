import { describe, it, expect } from 'vitest';
import type { MobPilotEvent } from '@mobpilot/shared';
import { EventBus } from './event-bus';

const event: MobPilotEvent = {
  type: 'device.connected',
  deviceId: 'EMU1',
  timestamp: '2026-05-22T10:00:00.000Z',
};

describe('EventBus', () => {
  it('delivers a published event to every active subscriber', () => {
    const bus = new EventBus();
    const received: MobPilotEvent[] = [];
    bus.subscribe((e) => received.push(e));
    bus.subscribe((e) => received.push(e));
    bus.publish(event);
    expect(received).toHaveLength(2);
  });

  it('subscribe() returns an unsubscribe function that stops delivery', () => {
    const bus = new EventBus();
    const received: MobPilotEvent[] = [];
    const unsubscribe = bus.subscribe((e) => received.push(e));
    bus.publish(event);
    unsubscribe();
    bus.publish(event);
    expect(received).toHaveLength(1);
  });

  it('watch() yields each published event then stops when the consumer breaks', async () => {
    const bus = new EventBus();
    const yielded: MobPilotEvent[] = [];
    // Run watch in the background; publish two events; break.
    const consumer = (async () => {
      for await (const e of bus.watch()) {
        yielded.push(e);
        if (yielded.length >= 2) break;
      }
    })();
    // Schedule publishes on the next microtask so the consumer has subscribed.
    queueMicrotask(() => {
      bus.publish(event);
      bus.publish({ ...event, deviceId: 'EMU2' });
    });
    await consumer;
    expect(yielded.map((e) => e.deviceId)).toEqual(['EMU1', 'EMU2']);
  });
});
