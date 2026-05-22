import { describe, it, expect, afterEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ApiClient } from './api-client.js';

let server: Server | undefined;

afterEach(() => {
  server?.close();
  server = undefined;
});

/** Starts a stub HTTP server; resolves with its base URL and a request log. */
async function stub(handler: (method: string, url: string) => unknown): Promise<{
  url: string;
  seen: Array<{ method: string; url: string; body?: unknown }>;
}> {
  const seen: Array<{ method: string; url: string; body?: unknown }> = [];
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      seen.push({
        method: req.method ?? '',
        url: req.url ?? '',
        body: raw.length > 0 ? JSON.parse(raw) : undefined,
      });
      const body = handler(req.method ?? '', req.url ?? '');
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(body));
    });
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const { port } = server!.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, seen };
}

describe('ApiClient', () => {
  it('listDevices GETs /api/v1/devices', async () => {
    const { url, seen } = await stub(() => [{ id: 'EMU1' }]);
    const client = new ApiClient(url);
    expect(await client.listDevices()).toEqual([{ id: 'EMU1' }]);
    expect(seen[0]).toEqual({ method: 'GET', url: '/api/v1/devices' });
  });

  it('executeDsl POSTs /api/v1/dsl/execute', async () => {
    const { url, seen } = await stub(() => ({ status: 'passed' }));
    const client = new ApiClient(url);
    const res = await client.executeDsl('EMU1', { version: 1, name: 'x', steps: [] });
    expect(res).toEqual({ status: 'passed' });
    expect(seen[0]!.method).toBe('POST');
    expect(seen[0]!.url).toBe('/api/v1/dsl/execute');
    expect(seen[0]!.body).toEqual({
      deviceId: 'EMU1',
      script: { version: 1, name: 'x', steps: [] },
    });
  });

  it('URL-encodes path parameters', async () => {
    const { url, seen } = await stub(() => ({ ok: true }));
    const client = new ApiClient(url);
    await client.uninstallApp('EMU1', 'com.a/b');
    expect(seen[0]!.url).toBe('/api/v1/devices/EMU1/apps/com.a%2Fb');
  });

  it('throws on a non-2xx response', async () => {
    server = createServer((_req, res) => { res.statusCode = 500; res.end('boom'); });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const { port } = server!.address() as AddressInfo;
    const client = new ApiClient(`http://127.0.0.1:${port}`);
    await expect(client.listDevices()).rejects.toThrow('API 500');
  });
});
