export interface McpConfig {
  mcpServers: Record<string, { command: string; args: string[]; env: Record<string, string> }>;
}

export interface McpRuntime {
  /** Node-compatible binary to run the MCP server. Default: 'node'. Packaged
   *  Electron passes `process.execPath` + sets ELECTRON_RUN_AS_NODE=1 so the
   *  same binary doubles as Node.js — no system Node dependency. */
  command?: string;
  /** Extra env vars forwarded to the MCP server subprocess. */
  extraEnv?: Record<string, string>;
}

/** Builds the `--mcp-config` object that registers the mobpilot MCP server. */
export function buildMcpConfig(
  mcpServerPath: string,
  apiBaseUrl: string,
  runtime: McpRuntime = {},
): McpConfig {
  return {
    mcpServers: {
      mobpilot: {
        command: runtime.command ?? 'node',
        args: [mcpServerPath],
        env: {
          MOBPILOT_API: apiBaseUrl,
          ...(runtime.extraEnv ?? {}),
        },
      },
    },
  };
}

/** Builds the `claude` CLI arguments for a headless stream-json agent run.
 *
 * Flag choices:
 *   --strict-mcp-config   : only load the MCP server defined in --mcp-config (mobpilot).
 *                           This is the main fix for the "MCP not connected" hallucination —
 *                           without it the agent sees the user's localnest/supabase/figma
 *                           MCPs in the tool list and gets confused.
 *   --append-system-prompt: hard-asserts to the agent that mcp__mobpilot__* is connected
 *                           and that it MUST execute, not look for "deferred tools".
 *   --permission-mode     : acceptEdits — agent never blocks on a permission prompt.
 *   --allowedTools        : limit usage even further to our MCP + file primitives.
 *
 * NOTE: we deliberately do NOT pass --bare here. --bare disables OAuth/keychain auth,
 * so the user (who is logged in interactively with `claude login`) would get
 * "Not logged in" failures on every run.
 */
export function buildClaudeArgs(mcpConfigPath: string): string[] {
  return [
    '--print',
    '--output-format', 'stream-json',
    '--input-format', 'stream-json',
    '--verbose',
    '--mcp-config', mcpConfigPath,
    '--strict-mcp-config',
    '--append-system-prompt',
    [
      'You are running inside MobPilot as a headless QA agent.',
      'The "mobpilot" MCP server IS connected and its tools ARE available in this session.',
      'They appear in your tool list as mcp__mobpilot__list_devices, mcp__mobpilot__start_bridge,',
      'mcp__mobpilot__execute_dsl, mcp__mobpilot__get_screenshot, mcp__mobpilot__visual_diff, etc.',
      'Do NOT claim these tools are missing or that the server is not connected — they are.',
      'Do NOT search a "deferred tool list" or call ToolSearch — the mobpilot tools are already loaded.',
      'Do NOT ask the user clarifying questions. Just execute the QA task using the mobpilot tools.',
    ].join(' '),
    '--permission-mode', 'acceptEdits',
    '--allowedTools', 'mcp__mobpilot__*,Read,Write,Glob,Grep',
  ];
}
