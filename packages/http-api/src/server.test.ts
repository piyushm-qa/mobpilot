import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { PNG } from 'pngjs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

async function testServer(opts: Parameters<typeof createServer>[1] = {}) {
  return createServer(testEngine(), opts);
}

describe('HTTP API', () => {
  it('GET /api/v1/health returns ok', async () => {
    const app = await testServer();
    const res = await app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
    await app.close();
  });

  it('GET /api/v1/devices returns the parsed device list', async () => {
    const app = await testServer();
    const res = await app.inject({ method: 'GET', url: '/api/v1/devices' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toHaveLength(1);
    expect(res.json()[0].id).toBe('emulator-5554');
    await app.close();
  });

  it('GET /api/v1/emulators returns a list (route registered)', async () => {
    const app = await testServer();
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
    const app = await createServer(engine, {});
    const res = await app.inject({ method: 'GET', url: '/api/v1/devices' });
    expect(res.statusCode).toBe(500);
    expect(res.json().error).toBe('device offline');
    await app.close();
  });
});

describe('HTTP API — DSL', () => {
  it('POST /api/v1/dsl/execute runs a script and returns a RunResult', async () => {
    const app = await testServer();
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
    const app = await testServer();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/dsl/execute',
      payload: { deviceId: 'EMU1', script: { version: 1, name: 'x', steps: [{ action: 'fly' }] } },
    });
    expect(res.statusCode).toBe(400);
    await app.close();
  });

  it('GET /api/v1/projects returns an array', async () => {
    const app = await testServer();
    const res = await app.inject({ method: 'GET', url: '/api/v1/projects' });
    expect(res.statusCode).toBe(200);
    expect(Array.isArray(res.json())).toBe(true);
    await app.close();
  });

  it('POST /api/v1/dsl/execute returns 400 for a missing body', async () => {
    const app = await testServer();
    const res = await app.inject({ method: 'POST', url: '/api/v1/dsl/execute' });
    expect(res.statusCode).toBe(400);
    await app.close();
  });
});

describe('HTTP API — agent', () => {
  it('POST /api/v1/agent/run returns 503 when the agent is not configured', async () => {
    const app = await testServer();
    const res = await app.inject({
      method: 'POST', url: '/api/v1/agent/run', payload: { goal: 'test login' },
    });
    expect(res.statusCode).toBe(503);
    await app.close();
  });

  it('POST /api/v1/agent/run returns 400 for an empty goal when configured', async () => {
    const app = await createServer(testEngine(), {
      agent: { claudeBin: 'claude', mcpServerPath: '/tmp/mcp.js', apiBaseUrl: 'http://127.0.0.1:8686' },
    });
    const res = await app.inject({
      method: 'POST', url: '/api/v1/agent/run', payload: { goal: '   ' },
    });
    expect(res.statusCode).toBe(400);
    await app.close();
  });
});

describe('HTTP API — run history', () => {
  it('GET /api/v1/runs is an empty array when reporting is unconfigured', async () => {
    const app = await testServer();
    const res = await app.inject({ method: 'GET', url: '/api/v1/runs' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([]);
    await app.close();
  });

  it('persists a dsl run and serves it back via /runs', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mobpilot-runs-test-'));
    try {
      const app = await createServer(testEngine(), { reportsRoot: root });
      const run = await app.inject({
        method: 'POST',
        url: '/api/v1/dsl/execute',
        payload: {
          deviceId: 'EMU1',
          script: { version: 1, name: 'noop', steps: [{ action: 'delay', ms: 1 }] },
        },
      });
      expect(run.statusCode).toBe(200);

      const list = await app.inject({ method: 'GET', url: '/api/v1/runs' });
      expect(list.json()).toHaveLength(1);
      expect(list.json()[0]).toMatchObject({ name: 'noop', status: 'passed', kind: 'dsl' });

      const id = list.json()[0].id;
      const detail = await app.inject({ method: 'GET', url: `/api/v1/runs/${id}` });
      expect(detail.json().result.name).toBe('noop');

      const report = await app.inject({ method: 'GET', url: `/api/v1/runs/${id}/report` });
      expect(report.headers['content-type']).toContain('text/html');
      expect(report.body).toContain('noop');

      await app.close();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('GET /api/v1/runs/:id returns 404 for an unknown id', async () => {
    const app = await testServer();
    const res = await app.inject({ method: 'GET', url: '/api/v1/runs/nope' });
    expect(res.statusCode).toBe(404);
    await app.close();
  });
});

function solidPngBase64(rgba: [number, number, number, number]): string {
  const png = new PNG({ width: 2, height: 2 });
  for (let i = 0; i < 4; i++) {
    png.data[i * 4] = rgba[0];
    png.data[i * 4 + 1] = rgba[1];
    png.data[i * 4 + 2] = rgba[2];
    png.data[i * 4 + 3] = rgba[3];
  }
  return PNG.sync.write(png).toString('base64');
}

describe('HTTP API — visual-diff', () => {
  it('POST /api/v1/visual-diff with a base64 reference returns a diff', async () => {
    // The fake engine returns the same PNG bytes for screenshot.
    const enginePng = Buffer.from(solidPngBase64([255, 0, 0, 255]), 'base64');
    const engine = testEngine();
    engine.screenshot = async () => enginePng;
    const app = await createServer(engine, {});

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/visual-diff',
      payload: {
        deviceId: 'EMU1',
        reference: { kind: 'base64', data: solidPngBase64([255, 0, 0, 255]) },
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().mismatchPixels).toBe(0);
    expect(res.json().mismatchRatio).toBe(0);
    expect(typeof res.json().diffImageBase64).toBe('string');
    await app.close();
  });

  it('POST /api/v1/visual-diff returns 400 when image dimensions differ', async () => {
    const engine = testEngine();
    // 2x2 red screenshot
    engine.screenshot = async () => Buffer.from(solidPngBase64([255, 0, 0, 255]), 'base64');
    const app = await createServer(engine, {});

    // 1x1 reference — different size
    const png = new PNG({ width: 1, height: 1 });
    png.data.set([0, 255, 0, 255]);
    const refBase64 = PNG.sync.write(png).toString('base64');

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/visual-diff',
      payload: { deviceId: 'EMU1', reference: { kind: 'base64', data: refBase64 } },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toContain('image dimensions differ');
    await app.close();
  });

  it('GET /api/v1/figma/.../image returns 503 when figma is not configured', async () => {
    const app = await testServer();
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/figma/files/KEY/nodes/12%3A34/image',
    });
    expect(res.statusCode).toBe(503);
    await app.close();
  });

  it('POST /api/v1/visual-diff returns 400 for a malformed body', async () => {
    const app = await testServer();
    const res = await app.inject({
      method: 'POST', url: '/api/v1/visual-diff', payload: { deviceId: 'EMU1' },
    });
    expect(res.statusCode).toBe(400);
    await app.close();
  });
});

describe('HTTP API — port forwarding and emulator stop', () => {
  it('POST /devices/:id/forward calls engine.forwardPort', async () => {
    const engine = testEngine();
    let seen: { id?: string; local?: number; remote?: number } = {};
    engine.forwardPort = async (id, local, remote) => {
      seen = { id, local, remote };
    };
    const app = await createServer(engine, {});
    const res = await app.inject({
      method: 'POST', url: '/api/v1/devices/EMU1/forward',
      payload: { localPort: 8080, remotePort: 9090 },
    });
    expect(res.statusCode).toBe(200);
    expect(seen).toEqual({ id: 'EMU1', local: 8080, remote: 9090 });
    await app.close();
  });

  it('DELETE /emulators/:id calls engine.stopEmulator', async () => {
    const engine = testEngine();
    let killed = '';
    engine.stopEmulator = async (id) => {
      killed = id;
    };
    const app = await createServer(engine, {});
    const res = await app.inject({ method: 'DELETE', url: '/api/v1/emulators/emulator-5554' });
    expect(res.statusCode).toBe(200);
    expect(killed).toBe('emulator-5554');
    await app.close();
  });
});

describe('HTTP API — webhooks', () => {
  let webhooksDir: string;
  let webhooksPath: string;

  beforeEach(async () => {
    webhooksDir = await mkdtemp(join(tmpdir(), 'mobpilot-webhooks-test-'));
    webhooksPath = join(webhooksDir, 'webhooks.json');
  });

  afterEach(async () => {
    await rm(webhooksDir, { recursive: true, force: true });
  });

  it('POST /api/v1/webhooks registers, GET lists, DELETE removes', async () => {
    const app = await createServer(testEngine(), { webhooksFile: webhooksPath });
    const create = await app.inject({
      method: 'POST', url: '/api/v1/webhooks',
      payload: { url: 'https://example.test/hook' },
    });
    expect(create.statusCode).toBe(200);
    const id = create.json().id as string;
    expect(id).toMatch(/[0-9a-f-]+/);

    const list = await app.inject({ method: 'GET', url: '/api/v1/webhooks' });
    expect(list.json()).toHaveLength(1);

    const remove = await app.inject({ method: 'DELETE', url: `/api/v1/webhooks/${id}` });
    expect(remove.statusCode).toBe(200);

    const empty = await app.inject({ method: 'GET', url: '/api/v1/webhooks' });
    expect(empty.json()).toEqual([]);

    await app.close();
  });

  it('POST /api/v1/webhooks returns 400 for a missing url', async () => {
    const app = await createServer(testEngine(), { webhooksFile: webhooksPath });
    const res = await app.inject({
      method: 'POST', url: '/api/v1/webhooks', payload: {},
    });
    expect(res.statusCode).toBe(400);
    await app.close();
  });
});
