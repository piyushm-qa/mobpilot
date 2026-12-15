#!/usr/bin/env node
import { isMainThread } from 'node:worker_threads';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createMcpServer } from './server.js';

const env = process.env;
const apiBaseUrl = env['MOBPILOT_API'] ?? 'http://127.0.0.1:8686';

async function main(): Promise<void> {
  const server = createMcpServer(apiBaseUrl, env['MOBPILOT_TOKEN'] ?? '', {
    projectId: env['MOBPILOT_PROJECT_ID'] ?? '',
    sessionId: env['MOBPILOT_SESSION_ID'] ?? '',
    platform: env['MOBPILOT_PLATFORM'] === 'web' ? 'web' : 'android',
    webPanel: env['MOBPILOT_WEB_PANEL'] === '1',
    insights: env['MOBPILOT_PURPOSE'] === 'insights',
    deviceId: env['MOBPILOT_DEVICE_ID'] || undefined,
    mode: env['MOBPILOT_MODE'] || undefined,
    devicePlatform: env['MOBPILOT_DEVICE_PLATFORM'] === 'ios' ? 'ios' : env['MOBPILOT_DEVICE_PLATFORM'] === 'android' ? 'android' : undefined,
    role: env['MOBPILOT_ROLE'] === 'lead' ? 'lead' : env['MOBPILOT_ROLE'] === 'member' ? 'member' : undefined,
    teamId: env['MOBPILOT_TEAM_ID'] || undefined,
    webTab: env['MOBPILOT_WEB_TAB'] || undefined,
    surface: env['MOBPILOT_SURFACE'] || undefined,
    harness: env['MOBPILOT_HARNESS'] === 'codex' ? 'codex' : undefined,
  });
  await server.connect(new StdioServerTransport());
}

// This file also runs as the worker that reads a PDF's text (read-file.ts): only the main thread serves the tools.
if (isMainThread) {
  main().catch((err: unknown) => {
    console.error('mobpilot-mcp failed to start:', err);
    process.exit(1);
  });
}
