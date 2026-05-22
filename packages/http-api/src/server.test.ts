import { describe, it, expect } from 'vitest';
import { DeviceEngine, AdbClient } from '@mobpilot/core-engine';
import { fakeRunner, argsInclude } from '@mobpilot/core-engine/src/adb/test-utils';
import { createServer } from './server';

function testEngine() {
  return new DeviceEngine(
    new AdbClient(
      fakeRunner([
        {
          match: argsInclude('devices', '-l'),
          out: 'List of devices attached\nemulator-5554 device model:Pixel\n',
        },
      ]),
    ),
  );
}

function testServer(opts: Parameters<typeof createServer>[1] = {}) {
  return createServer(testEngine(), opts);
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

describe('HTTP API — DSL', () => {
  it('POST /api/v1/dsl/execute runs a script and returns a RunResult', async () => {
    const app = testServer();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/dsl/execute',
      payload: {
        deviceId: 'EMU1',
        script: { version: 1, name: 'noop', steps: [{ action: 'delay', ms: 1 }] },
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('passed');
    expect(res.json().name).toBe('noop');
    await app.close();
  });

  it('maps an invalid script to a 400', async () => {
    const app = testServer();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/dsl/execute',
      payload: { deviceId: 'EMU1', script: { version: 1, name: 'x', steps: [{ action: 'fly' }] } },
    });
    expect(res.statusCode).toBe(400);
    await app.close();
  });

  it('GET /api/v1/projects returns an array', async () => {
    const app = testServer();
    const res = await app.inject({ method: 'GET', url: '/api/v1/projects' });
    expect(res.statusCode).toBe(200);
    expect(Array.isArray(res.json())).toBe(true);
    await app.close();
  });

  it('POST /api/v1/dsl/execute returns 400 for a missing body', async () => {
    const app = testServer();
    const res = await app.inject({ method: 'POST', url: '/api/v1/dsl/execute' });
    expect(res.statusCode).toBe(400);
    await app.close();
  });
});

describe('HTTP API — agent', () => {
  it('POST /api/v1/agent/run returns 503 when the agent is not configured', async () => {
    const app = testServer();
    const res = await app.inject({
      method: 'POST', url: '/api/v1/agent/run', payload: { goal: 'test login' },
    });
    expect(res.statusCode).toBe(503);
    await app.close();
  });

  it('POST /api/v1/agent/run returns 400 for an empty goal when configured', async () => {
    const app = createServer(testEngine(), {
      agent: { claudeBin: 'claude', mcpServerPath: '/tmp/mcp.js', apiBaseUrl: 'http://127.0.0.1:8686' },
    });
    const res = await app.inject({
      method: 'POST', url: '/api/v1/agent/run', payload: { goal: '   ' },
    });
    expect(res.statusCode).toBe(400);
    await app.close();
  });
});
