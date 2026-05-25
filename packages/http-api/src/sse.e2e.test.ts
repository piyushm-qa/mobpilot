import { describe, it, expect } from 'vitest';
import type { AddressInfo } from 'node:net';
import { DeviceEngine, AdbClient } from '@mobpilot/core-engine';
import { fakeRunner, argsInclude } from '@mobpilot/core-engine/src/adb/test-utils';
import { createServer } from './server';

describe('SSE /api/v1/events', () => {
  it('streams a device.connected event then stops on client disconnect', async () => {
    const engine = new DeviceEngine(
      new AdbClient(
        fakeRunner([
          {
            match: argsInclude('devices', '-l'),
            out: 'List of devices attached\nemulator-5554 device model:Pixel\n',
          },
        ]),
      ),
    );
    const app = await createServer(engine, { watchIntervalMs: 20 });
    await app.listen({ host: '127.0.0.1', port: 0 });
    const { port } = app.server.address() as AddressInfo;

    const controller = new AbortController();
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/events`, {
      signal: controller.signal,
    });
    expect(res.headers.get('content-type')).toContain('text/event-stream');

    const reader = res.body!.getReader();
    const { value } = await reader.read();
    const text = new TextDecoder().decode(value);
    expect(text).toContain('"type":"device.connected"');
    expect(text).toContain('"deviceId":"emulator-5554"');

    controller.abort();
    await reader.cancel().catch(() => {});
    await app.close();
  }, 3000);
});
