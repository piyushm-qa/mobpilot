import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { ApiClient } from './api-client.js';
import { buildTools } from './tools.js';

/** Builds an MCP server whose tools proxy the MobPilot API at `apiBaseUrl`. */
export function createMcpServer(apiBaseUrl: string): McpServer {
  const server = new McpServer({ name: 'mobpilot', version: '0.1.0' });
  const api = new ApiClient(apiBaseUrl);
  for (const tool of buildTools(api)) {
    server.tool(
      tool.name,
      tool.description,
      tool.inputShape,
      // McpResult.content is structurally compatible with CallToolResult.content at
      // runtime; the SDK's discriminated-union type is stricter than our local interface,
      // so we cast through unknown here (SDK-glue adaptation).
      (args) => tool.handler(args as Record<string, unknown>) as Promise<CallToolResult>,
    );
  }
  return server;
}
