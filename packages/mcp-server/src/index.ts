#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createMcpServer } from './server.js';

const apiBaseUrl = process.env['MOBPILOT_API'] ?? 'http://127.0.0.1:8686';

async function main(): Promise<void> {
  const server = createMcpServer(apiBaseUrl);
  await server.connect(new StdioServerTransport());
}

main().catch((err: unknown) => {
  console.error('mobpilot-mcp failed to start:', err);
  process.exit(1);
});
