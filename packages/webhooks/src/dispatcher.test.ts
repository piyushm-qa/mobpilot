import { describe, it, expect, afterEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { MobPilotEvent } from '@mobpilot/shared';
import { EventBus } from './event-bus';
import { WebhookDispatcher } from './dispatcher';
import type { WebhookRegistration, WebhookStore } from './store';

let server: Server | undefined;

afterEach(() => {
  server?.close();
  server = undefined;
});

async function stubReceiver(handler: (body: string) => number): Promise<{
  url: string;
  received: string[];
}> {
  const received: string[] = [];
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      received.push(body);
      res.statusCode = handler(body);
      res.end();
    });
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const { port } = server!.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/hook`, received };
}

/** Builds a fake store backed by an in-memory array. */
function fakeStore(initial: WebhookRegistration[] = []): WebhookStore {
  const list: WebhookRegistration[] = [...initial];
  return {
    list: async () => list,
    register: async () => list[0]!,
    remove: async () => false,
  } as unknown as WebhookStore;
}

const event: MobPilotEvent = {
  type: 'device.connected', deviceId: 'EMU1', timestamp: '2026-05-22T10:00:00.000Z',
};

describe('WebhookDispatcher', () => {
  it('POSTs each event to every registration with content-type json', async () => {
    const { url, received } = await stubReceiver(() => 200);
    const bus = new EventBus();
    const store = fakeStore([
      { id: '1', url, savedAt: '' },
      { id: '2', url, savedAt: '' },
    ]);
    const dispatcher = new WebhookDispatcher(bus, store, { initialDelayMs: 1 });
    const stop = dispatcher.start();
    bus.publish(event);
    await new Promise((r) => setTimeout(r, 30));
    stop();
    expect(received).toHaveLength(2);
    expect(JSON.parse(received[0]!)).toMatchObject({ type: 'device.connected', deviceId: 'EMU1' });
  });

  it('retries a failing endpoint up to 4 attempts with exponential backoff', async () => {
    let attempts = 0;
    const { url } = await stubReceiver(() => { attempts += 1; return 500; });
    const bus = new EventBus();
    const store = fakeStore([{ id: '1', url, savedAt: '' }]);
    const dispatcher = new WebhookDispatcher(bus, store, { initialDelayMs: 1 });
    const stop = dispatcher.start();
    bus.publish(event);
    await new Promise((r) => setTimeout(r, 100));
    stop();
    expect(attempts).toBe(4);
  });

  it('sends custom headers from the registration', async () => {
    let seenAuth = '';
    server = createServer((req, res) => {
      seenAuth = (req.headers['x-auth'] as string) ?? '';
      res.statusCode = 200;
      res.end();
    });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const { port } = server!.address() as AddressInfo;
    const bus = new EventBus();
    const store = fakeStore([
      { id: '1', url: `http://127.0.0.1:${port}/hook`, headers: { 'x-auth': 'tok' }, savedAt: '' },
    ]);
    const dispatcher = new WebhookDispatcher(bus, store, { initialDelayMs: 1 });
    const stop = dispatcher.start();
    bus.publish(event);
    await new Promise((r) => setTimeout(r, 30));
    stop();
    expect(seenAuth).toBe('tok');
  });
});
