import { createHmac } from 'node:crypto';
import type { MobPilotEvent } from '@mobpilot/shared';
import type { EventBus } from './event-bus';
import type { WebhookRegistration, WebhookStore } from './store';

export interface DispatcherOptions {
  /** First retry delay; later attempts double it (default 100ms). */
  initialDelayMs?: number;
  /** Maximum attempts including the first try (default 4). */
  maxAttempts?: number;
  /** Per-attempt timeout (default 10 s). */
  timeoutMs?: number;
  /** fetch to use; the API passes one that enforces outbound URL rules. */
  fetchImpl?: typeof fetch;
}

/**
 * `x-mobpilot-signature: sha256=<hex HMAC of "<timestamp>.<body>">`, with the
 * timestamp in `x-mobpilot-timestamp`, so receivers can verify the sender and
 * reject replays.
 */
export function signWebhook(secret: string, timestamp: string, body: string): string {
  return `sha256=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
}

/** Subscribes to an EventBus and POSTs each event to every WebhookStore entry. */
export class WebhookDispatcher {
  private readonly initialDelayMs: number;
  private readonly maxAttempts: number;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(
    private readonly bus: EventBus,
    private readonly store: WebhookStore,
    options: DispatcherOptions = {},
  ) {
    this.initialDelayMs = options.initialDelayMs ?? 100;
    this.maxAttempts = options.maxAttempts ?? 4;
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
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
    const body = JSON.stringify(event);
    // Log the host only: webhook URLs often carry tokens in their path or query.
    const where = (() => { try { return new URL(reg.url).host; } catch { return 'invalid url'; } })();
    for (let attempt = 0; attempt < this.maxAttempts; attempt++) {
      try {
        const timestamp = String(Math.floor(Date.now() / 1000));
        const res = await this.fetchImpl(reg.url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...(reg.headers ?? {}),
            ...(reg.secret ? { 'x-mobpilot-timestamp': timestamp, 'x-mobpilot-signature': signWebhook(reg.secret, timestamp, body) } : {}),
          },
          body,
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        if (res.ok) return;
        if (attempt === this.maxAttempts - 1) {
          console.error(`webhook to ${where} failed after ${this.maxAttempts} attempts: HTTP ${res.status}`);
          return;
        }
      } catch (err) {
        if (attempt === this.maxAttempts - 1) {
          console.error(`webhook to ${where} failed after ${this.maxAttempts} attempts: ${(err as Error).message}`);
          return;
        }
      }
      await new Promise<void>((r) => setTimeout(r, this.initialDelayMs * 2 ** attempt));
    }
  }
}
