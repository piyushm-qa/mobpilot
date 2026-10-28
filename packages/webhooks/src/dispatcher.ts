import type { MobPilotEvent } from '@mobpilot/shared';
import type { EventBus } from './event-bus';
import type { WebhookRegistration, WebhookStore } from './store';

export interface DispatcherOptions {
  /** First retry delay; later attempts double it (default 100ms). */
  initialDelayMs?: number;
  /** Maximum attempts including the first try (default 4). */
  maxAttempts?: number;
}

/** Subscribes to an EventBus and POSTs each event to every WebhookStore entry. */
export class WebhookDispatcher {
  private readonly initialDelayMs: number;
  private readonly maxAttempts: number;

  constructor(
    private readonly bus: EventBus,
    private readonly store: WebhookStore,
    options: DispatcherOptions = {},
  ) {
    this.initialDelayMs = options.initialDelayMs ?? 100;
    this.maxAttempts = options.maxAttempts ?? 4;
  }

  /** Starts the subscription. Returns a function that stops it. */
  start(): () => void {
    return this.bus.subscribe((event) => {
      void this.fanOut(event);
    });
  }

  private async fanOut(event: MobPilotEvent): Promise<void> {
    const registrations = await this.store.list();
    await Promise.all(registrations.map((reg) => this.deliver(reg, event)));
  }

  private async deliver(reg: WebhookRegistration, event: MobPilotEvent): Promise<void> {
    for (let attempt = 0; attempt < this.maxAttempts; attempt++) {
      try {
        const res = await fetch(reg.url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...(reg.headers ?? {}) },
          body: JSON.stringify(event),
        });
        if (res.ok) return;
        if (attempt === this.maxAttempts - 1) {
          console.error(`webhook ${reg.url} failed after ${this.maxAttempts} attempts: HTTP ${res.status}`);
          return;
        }
      } catch (err) {
        if (attempt === this.maxAttempts - 1) {
          console.error(`webhook ${reg.url} threw after ${this.maxAttempts} attempts:`, err);
          return;
        }
      }
      await new Promise<void>((r) => setTimeout(r, this.initialDelayMs * 2 ** attempt));
    }
  }
}
