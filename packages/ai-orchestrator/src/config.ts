export interface McpConfig {
  mcpServers: Record<string, { command: string; args: string[]; env: Record<string, string> }>;
}

/** Builds the `--mcp-config` object that registers the mobpilot MCP server. */
export function buildMcpConfig(mcpServerPath: string, apiBaseUrl: string): McpConfig {
  return {
    mcpServers: {
      mobpilot: {
        command: 'node',
        args: [mcpServerPath],
        env: { MOBPILOT_API: apiBaseUrl },
      },
    },
  };
}

/** Builds the `claude` CLI arguments for a headless stream-json agent run. */
export function buildClaudeArgs(mcpConfigPath: string): string[] {
  return [
    '--print',
    '--output-format', 'stream-json',
    '--input-format', 'stream-json',
    '--verbose',
    '--mcp-config', mcpConfigPath,
    '--permission-mode', 'acceptEdits',
    '--allowedTools', 'mcp__mobpilot__*,Read,Write,Glob,Grep',
  ];
}
