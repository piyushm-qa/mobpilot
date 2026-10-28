import type { MobPilotEvent } from '@mobpilot/shared';

export type EventListener = (event: MobPilotEvent) => void;

/** Synchronous pub/sub of events, with an async-iterable adapter. */
export class EventBus {
  private readonly listeners = new Set<EventListener>();

  publish(event: MobPilotEvent): void {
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
  async *watch(): AsyncGenerator<MobPilotEvent> {
    const queue: MobPilotEvent[] = [];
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
