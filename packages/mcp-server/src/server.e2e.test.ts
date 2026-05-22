import { describe, it, expect, afterEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from './server.js';

let httpStub: Server | undefined;

afterEach(() => {
  httpStub?.close();
  httpStub = undefined;
});

async function stubApi(): Promise<string> {
  httpStub = createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify([{ id: 'EMU1', name: 'Pixel' }]));
  });
  await new Promise<void>((resolve) => httpStub!.listen(0, '127.0.0.1', resolve));
  const { port } = httpStub!.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

describe('MCP server (end to end)', () => {
  it('a client can list tools and call list_devices', async () => {
    const apiUrl = await stubApi();
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const mcp = createMcpServer(apiUrl);
    await mcp.connect(serverTransport);

    const client = new Client({ name: 'test-client', version: '0.0.0' });
    await client.connect(clientTransport);

    const tools = await client.listTools();
    expect(tools.tools.map((t) => t.name)).toContain('list_devices');

    const result = await client.callTool({ name: 'list_devices', arguments: {} });
    const content = result.content as Array<{ type: string; text?: string }>;
    expect(content[0]!.type).toBe('text');
    expect(content[0]!.text).toContain('EMU1');

    await client.close();
    await mcp.close();
  });
});
