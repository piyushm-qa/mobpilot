import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentEvent } from '@mobpilot/shared';
import { buildClaudeArgs, buildMcpConfig } from './config';
import { type ProcessRunner, spawnClaude } from './process';
import { parseAgentEvent } from './stream-json';
import { ensureAgentWorkspace } from './workspace';

export interface AgentConfig {
  claudeBin: string;
  /** Path of the bundled MCP server (bundle.mjs). */
  mcpServerPath: string;
  /** Node-compatible binary for the MCP server (Electron with ELECTRON_RUN_AS_NODE=1). */
  mcpRuntimeCommand?: string;
  /** Base env for the MCP server (API url + token + ELECTRON_RUN_AS_NODE). */
  mcpEnv: Record<string, string>;
  /** Agent cwd; bundled skills are provisioned here. */
  workspaceDir: string;
  /** General QA skills shipped with the app, copied into the workspace next to the built-in ones. */
  extraSkillsDir?: string;
  model?: string;
}

export interface StartOptions {
  prompt: string;
  /** Per-session MCP env: project/session/device ids. */
  sessionEnv: Record<string, string>;
  addDirs?: string[];
  resume?: string;
  allowBash?: boolean;
  model?: string;
}

export interface AgentSession {
  events: AsyncGenerator<AgentEvent>;
  reply: (text: string) => void;
  stop: () => void;
}

export function encodeUserMessage(content: string): string {
  return JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n';
}

/** Starts an interactive Claude session with the MobPilot MCP server and skills. */
export async function startAgent(
  config: AgentConfig,
  opts: StartOptions,
  runner: ProcessRunner = spawnClaude,
): Promise<AgentSession> {
  await ensureAgentWorkspace(config.workspaceDir, config.extraSkillsDir);
  const dir = await mkdtemp(join(tmpdir(), 'mobpilot-agent-'));
  const mcpConfigPath = join(dir, 'mcp.json');
  await writeFile(mcpConfigPath, JSON.stringify(buildMcpConfig(
    config.mcpServerPath,
    { ...config.mcpEnv, ...opts.sessionEnv },
    config.mcpRuntimeCommand,
  )));
  const args = buildClaudeArgs({
    mcpConfigPath,
    model: opts.model ?? config.model,
    addDirs: opts.addDirs,
    resume: opts.resume,
    allowBash: opts.allowBash,
  });
  const handle = runner(config.claudeBin, args, encodeUserMessage(opts.prompt), {
    cwd: config.workspaceDir,
    env: {
      ...process.env,
      // ask_user blocks until the user answers; keep Claude from timing the tool out.
      MCP_TOOL_TIMEOUT: '86400000',
      MCP_TIMEOUT: '30000',
      // Load every mobpilot tool schema up front. With tool search on (Claude Code's
      // default), MCP tools are deferred until the model calls ToolSearch, which this
      // agent isn't allowed to use, so it called tools with empty arguments.
      ENABLE_TOOL_SEARCH: 'false',
    },
  });
  let stopped = false;

  async function* events(): AsyncGenerator<AgentEvent> {
    let sawResult = false;
    try {
      for await (const line of handle.lines) {
        for (const event of parseAgentEvent(line)) {
          if (event.kind === 'result') sawResult = true;
          yield event;
        }
      }
      const exit = await handle.exited;
      if (!stopped && exit.error && !sawResult) yield { kind: 'error', message: exit.error };
    } finally {
      handle.kill();
      await rm(dir, { recursive: true, force: true });
    }
  }

  return {
    events: events(),
    reply: (text) => handle.send(encodeUserMessage(text)),
    stop: () => { stopped = true; handle.endInput(); handle.kill(); },
  };
}
