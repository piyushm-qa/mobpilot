import { describe, it, expect } from 'vitest';
import { DeviceEngine, AdbClient } from '@mobpilot/core-engine';
import { fakeRunner, argsInclude } from '@mobpilot/core-engine/src/adb/test-utils';
import { createServer } from './server';

function testServer() {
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
  return createServer(engine, {});
}

describe('HTTP API', () => {
  it('GET /api/v1/health returns ok', async () => {
    const app = testServer();
    const res = await app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
    await app.close();
  });

  it('GET /api/v1/devices returns the parsed device list', async () => {
    const app = testServer();
    const res = await app.inject({ method: 'GET', url: '/api/v1/devices' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toHaveLength(1);
    expect(res.json()[0].id).toBe('emulator-5554');
    await app.close();
  });

  it('GET /api/v1/emulators returns a list (route registered)', async () => {
    const app = testServer();
    const res = await app.inject({ method: 'GET', url: '/api/v1/emulators' });
    expect(res.statusCode).toBe(200);
    expect(Array.isArray(res.json())).toBe(true);
    await app.close();
  });

  it('maps an engine error to a 500 with an error message', async () => {
    const engine = new DeviceEngine(
      new AdbClient(async () => {
        throw new Error('device offline');
      }),
    );
    const app = createServer(engine, {});
    const res = await app.inject({ method: 'GET', url: '/api/v1/devices' });
    expect(res.statusCode).toBe(500);
    expect(res.json().error).toBe('device offline');
    await app.close();
  });
});
