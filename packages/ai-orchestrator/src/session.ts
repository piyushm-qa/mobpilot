import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildClaudeArgs, buildMcpConfig } from './config';
import { type ProcessRunner, type SpawnHandle, spawnClaude } from './process';
import { type AgentEvent, parseAgentEvent } from './stream-json';

export interface AgentConfig {
  claudeBin: string;     // the `claude` executable (name or absolute path)
  mcpServerPath: string; // path to the built mobpilot-mcp entry (dist/index.js)
  apiBaseUrl: string;    // the MobPilot HTTP API base URL
  /** Node-compatible binary to run the MCP server. Default: 'node'. Packaged
   *  Electron passes `process.execPath` so the same binary doubles as Node. */
  mcpRuntimeCommand?: string;
  /** Extra env vars for the MCP server process (e.g. ELECTRON_RUN_AS_NODE=1). */
  mcpRuntimeEnv?: Record<string, string>;
}

/** Live handle on a running agent — events stream + a way to inject user replies. */
export interface AgentSession {
  events: AsyncGenerator<AgentEvent>;
  /** Inject a follow-up user message into the running Claude process. */
  reply: (text: string) => void;
  stop: () => void;
}

function encodeUserMessage(content: string): string {
  return JSON.stringify({
    type: 'user',
    message: { role: 'user', content },
  }) + '\n';
}

/**
 * Starts a Claude headless agent run with the mobpilot MCP server attached.
 * The returned session exposes:
 *   - events: async iterator of AgentEvents
 *   - reply(text): inject a new user message mid-stream
 *   - stop(): kill the underlying process
 */
export async function startAgent(
  goal: string,
  config: AgentConfig,
  runner: ProcessRunner = spawnClaude,
): Promise<AgentSession & { cleanup: () => Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), 'mobpilot-agent-'));
  const mcpConfigPath = join(dir, 'mcp.json');
  await writeFile(
    mcpConfigPath,
    JSON.stringify(buildMcpConfig(config.mcpServerPath, config.apiBaseUrl, {
      command: config.mcpRuntimeCommand,
      extraEnv: config.mcpRuntimeEnv,
    })),
  );
  const args = buildClaudeArgs(mcpConfigPath);
  const handle: SpawnHandle = runner(config.claudeBin, args, encodeUserMessage(goal));

  async function* events(): AsyncGenerator<AgentEvent> {
    try {
      for await (const line of handle.lines) {
        for (const event of parseAgentEvent(line)) yield event;
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  return {
    events: events(),
    reply: (text: string): void => handle.send(encodeUserMessage(text)),
    stop: (): void => handle.kill(),
    cleanup: async (): Promise<void> => {
      await rm(dir, { recursive: true, force: true });
    },
  };
}

/**
 * Back-compat wrapper used by tests and the existing /agent/run route — yields
 * events from a fire-and-forget run, no reply support.
 */
export async function* runAgent(
  goal: string,
  config: AgentConfig,
  runner: ProcessRunner = spawnClaude,
): AsyncGenerator<AgentEvent> {
  const session = await startAgent(goal, config, runner);
  try {
    for await (const ev of session.events) yield ev;
  } finally {
    session.stop();
  }
}
