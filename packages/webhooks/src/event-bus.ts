import type { DeviceEvent } from '@mobpilot/shared';

export type EventListener = (event: DeviceEvent) => void;

/** Synchronous pub/sub of DeviceEvents, with an async-iterable adapter. */
export class EventBus {
  private readonly listeners = new Set<EventListener>();

  publish(event: DeviceEvent): void {
    for (const listener of this.listeners) listener(event);
  }

  subscribe(listener: EventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Yields every event published while the consumer is iterating. The
   * subscription is released when the consumer breaks / returns.
   */
  async *watch(): AsyncGenerator<DeviceEvent> {
    const queue: DeviceEvent[] = [];
    let notify: (() => void) | null = null;
    const unsubscribe = this.subscribe((event) => {
      queue.push(event);
      const wake = notify;
      notify = null;
      wake?.();
    });
    try {
      while (true) {
        if (queue.length > 0) {
          yield queue.shift()!;
          continue;
        }
        await new Promise<void>((resolve) => {
          notify = resolve;
        });
      }
    } finally {
      unsubscribe();
    }
  }
}
