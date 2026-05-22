import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildClaudeArgs, buildMcpConfig } from './config';
import { type ProcessRunner, spawnClaude } from './process';
import { type AgentEvent, parseAgentEvent } from './stream-json';

export interface AgentConfig {
  claudeBin: string;     // the `claude` executable (name or absolute path)
  mcpServerPath: string; // path to the built mobpilot-mcp entry (dist/index.js)
  apiBaseUrl: string;    // the MobPilot HTTP API base URL
}

/**
 * Runs the Claude CLI headless against a testing goal, with the mobpilot MCP
 * server attached, and yields parsed AgentEvents. The `runner` defaults to the
 * real `claude` spawner; tests inject a fake.
 */
export async function* runAgent(
  goal: string,
  config: AgentConfig,
  runner: ProcessRunner = spawnClaude,
): AsyncGenerator<AgentEvent> {
  const dir = await mkdtemp(join(tmpdir(), 'mobpilot-agent-'));
  const mcpConfigPath = join(dir, 'mcp.json');
  try {
    await writeFile(
      mcpConfigPath,
      JSON.stringify(buildMcpConfig(config.mcpServerPath, config.apiBaseUrl)),
    );
    const args = buildClaudeArgs(mcpConfigPath);
    const stdin = JSON.stringify({
      type: 'user',
      message: { role: 'user', content: goal },
    }) + '\n';
    for await (const line of runner(config.claudeBin, args, stdin)) {
      for (const event of parseAgentEvent(line)) yield event;
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
