import { describe, it, expect, afterEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { PNG } from 'pngjs';
import { FigmaClient } from './figma';

let server: Server | undefined;

afterEach(() => {
  server?.close();
  server = undefined;
});

function tinyPng(): Buffer {
  const png = new PNG({ width: 1, height: 1 });
  png.data.set([0, 255, 0, 255]);
  return PNG.sync.write(png);
}

async function stub(image: Buffer): Promise<{
  baseUrl: string;
  seenTokens: string[];
}> {
  const seenTokens: string[] = [];
  server = createServer((req, res) => {
    seenTokens.push(req.headers['x-figma-token'] as string ?? '');
    if (req.url === '/images/img.png') {
      res.setHeader('content-type', 'image/png');
      res.end(image);
      return;
    }
    res.setHeader('content-type', 'application/json');
    const imageUrl = `http://127.0.0.1:${(server!.address() as AddressInfo).port}/images/img.png`;
    res.end(JSON.stringify({ err: null, images: { '12:34': imageUrl } }));
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const { port } = server!.address() as AddressInfo;
  return { baseUrl: `http://127.0.0.1:${port}`, seenTokens };
}

describe('FigmaClient', () => {
  it('fetches a rendered PNG for a node using the token header', async () => {
    const image = tinyPng();
    const { baseUrl, seenTokens } = await stub(image);
    const client = new FigmaClient('tok-1', baseUrl);
    const png = await client.getImage('FILEKEY', '12:34');
    expect(png).toEqual(image);
    expect(seenTokens[0]).toBe('tok-1');
  });

  it('throws when the Figma API returns an err field', async () => {
    server = createServer((_req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ err: 'invalid file key' }));
    });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const { port } = server!.address() as AddressInfo;
    const client = new FigmaClient('tok', `http://127.0.0.1:${port}`);
    await expect(client.getImage('FK', 'N')).rejects.toThrow('invalid file key');
  });

  it('throws when the node has no rendered image', async () => {
    server = createServer((_req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ err: null, images: { '12:34': null } }));
    });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const { port } = server!.address() as AddressInfo;
    const client = new FigmaClient('tok', `http://127.0.0.1:${port}`);
    await expect(client.getImage('FK', '12:34')).rejects.toThrow('did not render');
  });
});
