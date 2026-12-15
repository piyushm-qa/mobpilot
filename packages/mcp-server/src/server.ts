import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { ApiClient } from './api-client.js';
import { buildTools, type ToolScope } from './tools.js';

/** MCP server whose tools proxy the MobPilot API for one agent session. */
export function createMcpServer(apiBaseUrl: string, token: string, scope: ToolScope): McpServer {
  const server = new McpServer({ name: 'mobpilot', version: '4.0.0' });
  const api = new ApiClient(apiBaseUrl, token, scope.sessionId || undefined);
  for (const tool of buildTools(api, scope)) {
    server.tool(tool.name, tool.description, tool.inputShape, async (args) => {
      try {
        return (await tool.handler(args as Record<string, unknown>)) as CallToolResult;
      } catch (e) {
        // Return errors as tool results so the agent can adapt instead of the call failing opaquely.
        return { isError: true, content: [{ type: 'text', text: `Error: ${(e as Error).message}` }] } as CallToolResult;
      }
    });
  }
  return server;
}
