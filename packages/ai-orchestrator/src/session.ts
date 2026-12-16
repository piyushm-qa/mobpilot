import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentEvent, AgentHarness, TokenUsage } from '@mobpilot/shared';
import { accountEnv, type AccountRun } from './account-env';
import { startCodexAgent } from './codex/session';
import { MCP_SERVER_NAME, buildClaudeArgs, buildMcpConfig } from './config';
import { type ProcessRunner, spawnClaude } from './process';
import { parseAgentEvent } from './stream-json';
import { ensureAgentWorkspace } from './workspace';

export interface AgentConfig {
  /** The program that runs the agent; Claude Code unless it says Codex. */
  harness?: AgentHarness;
  claudeBin: string;
  codexBin?: string;
  /** Path of the bundled MCP server (bundle.mjs). */
  mcpServerPath: string;
  /** Node-compatible binary for the MCP server (Electron with ELECTRON_RUN_AS_NODE=1). */
  mcpRuntimeCommand?: string;
  /** Base env for the MCP server (API url + token + ELECTRON_RUN_AS_NODE). */
  mcpEnv: Record<string, string>;
  /** Agent cwd; the guides are provisioned here. */
  workspaceDir: string;
  /** Folder holding the QA playbook shipped with the app (qa-playbook/SKILL.md). */
  extraSkillsDir?: string;
  model?: string;
  /** The model of the helpers (sub-agents) that Claude Code starts; unset: Claude Code decides. */
  helperModel?: string;
  /** The account the program runs on (Settings → Agent); unset: this PC's own sign-in. */
  account?: AccountRun;
  /** What the agent's file tools must never open: the accounts' folders and this PC's sign-ins (Claude Code). */
  deny?: { folders?: string[]; files?: string[] };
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
  /** Switches the model from the next turn on. A program without it keeps the model it was started with. */
  setModel?: (model: string | undefined) => void;
  /** Asks the program to shrink the conversation to fit the model's context window; the shrinking ends like a turn. */
  compact?: () => void;
}

/** What Claude Code is sent to shrink its conversation (checked against Claude Code 2.1.335: it answers with a compact_boundary). */
export const CLAUDE_COMPACT = '/compact';

export function encodeUserMessage(content: string): string {
  return JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n';
}

/**
 * Why the mobpilot tools are missing from a session, from the statuses the CLI reports at init;
 * undefined when they connected (or the CLI reported no statuses). `pending` is not a failure:
 * the CLI settles every server before init, so it is never seen there today, and treating it as
 * one would stop healthy sessions if a later CLI reports init earlier.
 */
export function missingMcpServer(servers: { name: string; status: string }[] | undefined): string | undefined {
  if (!servers) return undefined;
  const status = servers.find((s) => s.name === MCP_SERVER_NAME)?.status ?? 'not registered';
  return status === 'connected' || status === 'pending' ? undefined : status;
}

/** What the user reads when an agent could not get MobPilot's tools. `why`: in a few words. */
export const toolsMissing = (why: string): string =>
  `MobPilot's tools did not connect to the agent (${why}), so the session was stopped before it could work without them. Send your message again to retry. If it happens again in a long session, start a new session: saved test cases, bugs, scripts and the agent's project notes carry over.`;

type ResultEvent = Extract<AgentEvent, { kind: 'result' }>;

/** The running totals the CLI reported at the previous turn of the same process. */
export interface TurnMeter { costUsd?: number; tokens?: TokenUsage }

const minus = (a: TokenUsage, b: TokenUsage): TokenUsage => ({
  input: a.input - b.input, output: a.output - b.output, cacheRead: a.cacheRead - b.cacheRead, cacheWrite: a.cacheWrite - b.cacheWrite,
});

/**
 * One turn's own cost and tokens. The CLI reports running totals for its process, and a session's
 * process lives across many turns (a reply goes to the same process), so a turn's share is the growth
 * since the previous turn. A total lower than before means the count started again, and is the turn's own.
 */
export function meterTurn(prev: TurnMeter, event: ResultEvent): { event: ResultEvent; next: TurnMeter } {
  const { processTokens, ...out } = event;
  const next: TurnMeter = { ...prev };
  if (event.costUsd !== undefined) {
    const grew = event.costUsd - (prev.costUsd ?? 0);
    // Rounded: subtracting two long sums leaves float noise like 2.0793256000000042.
    out.turnCostUsd = Math.round((grew >= 0 ? grew : event.costUsd) * 1e6) / 1e6;
    next.costUsd = event.costUsd;
  }
  if (processTokens) {
    const grew = minus(processTokens, prev.tokens ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
    out.tokens = Object.values(grew).some((n) => n < 0) ? processTokens : grew;
    next.tokens = processTokens;
  }
  return { event: out, next };
}

/** Starts an interactive session with the MobPilot MCP server and guides, on the program its config names. */
export async function startAgent(config: AgentConfig, opts: StartOptions, runner?: ProcessRunner): Promise<AgentSession> {
  return config.harness === 'codex' ? startCodexAgent(config, opts, runner) : startClaudeAgent(config, opts, runner);
}

async function startClaudeAgent(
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
    // The folder of the tools' settings holds MobPilot's key to its own API.
    deny: { folders: [...(config.deny?.folders ?? []), dir], files: config.deny?.files },
  });
  const handle = runner(config.claudeBin, args, encodeUserMessage(opts.prompt), {
    cwd: config.workspaceDir,
    env: {
      ...accountEnv('claude', process.env, config.account),
      // ask_user blocks until the user answers; keep Claude from timing the tool out.
      MCP_TOOL_TIMEOUT: '86400000',
      // The server itself starts in about a second, but the CLI's connect timer also counts time the
      // CLI spends busy. Resuming a long session loads its whole transcript first: a 2.1 GB one held
      // the CLI for ~48 s, past a 30 s limit, and the session came back without its tools.
      MCP_TIMEOUT: '120000',
      // Load every mobpilot tool schema up front. With tool search on (Claude Code's
      // default), MCP tools are deferred until the model calls ToolSearch, which this
      // agent isn't allowed to use, so it called tools with empty arguments.
      ENABLE_TOOL_SEARCH: 'false',
      // MobPilot keeps the agents' memory itself (Settings → Memory), per project. Claude Code's own auto memory would
      // write to one folder shared by every project and fight it.
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
      // The helpers it starts run on the model the user chose for them, whatever type of helper they are.
      ...(config.helperModel ? { CLAUDE_CODE_SUBAGENT_MODEL: config.helperModel, CLAUDE_CODE_SUBAGENT_MODEL_FORCE: '1' } : {}),
    },
  });
  let stopped = false;

  async function* events(): AsyncGenerator<AgentEvent> {
    let sawResult = false;
    // This process's totals at its previous turn; a new process (a resume) counts from zero again.
    let meter: TurnMeter = {};
    try {
      for await (const line of handle.lines) {
        for (const parsed of parseAgentEvent(line)) {
          let event = parsed;
          if (event.kind === 'result') {
            sawResult = true;
            const metered = meterTurn(meter, event);
            event = metered.event;
            meter = metered.next;
          }
          const missing = event.kind === 'init' ? missingMcpServer(event.mcpServers) : undefined;
          if (missing) {
            // Without its tools the agent can't test or save anything, and it would still spend a
            // paid turn saying so. Stop the CLI now, before the model answers.
            stopped = true;
            handle.kill();
            yield event;
            yield { kind: 'error', message: toolsMissing(missing) };
            return;
          }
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
    compact: () => handle.send(encodeUserMessage(CLAUDE_COMPACT)),
    stop: () => { stopped = true; handle.endInput(); handle.kill(); },
  };
}
