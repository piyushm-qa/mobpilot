import type { AgentEvent } from '@mobpilot/shared';
import { accountEnv } from '../account-env';
import { MCP_SERVER_NAME } from '../config';
import { spawnCodex, type ProcessRunner } from '../process';
import { toolsMissing, type AgentConfig, type AgentSession, type StartOptions } from '../session';
import { ensureAgentWorkspace } from '../workspace';
import { NO_ENVIRONMENT, codexInstructions, threadSettings } from './config';
import { CodexEvents } from './events';
import { CodexClient, CodexError, isObj, openCodex, signInProblem, versionProblem, ACCOUNT_SIGNED_OUT, NOT_SIGNED_IN, type CodexMessage, type Obj } from './protocol';

export const CODEX_ARGS = ['app-server'];

/** MobPilot's key to its own API. It goes to the tools by name, so it is in no message, log or command line. */
const SECRET_VARS = ['MOBPILOT_TOKEN'];

/** How long a conversation may take to be let go by the process that had it. */
const RESUME_WAIT_MS = 30_000;

const sleep = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });

/** The agent's events, in order, until it ends. */
class EventQueue {
  private items: AgentEvent[] = [];
  private closed = false;
  private wake?: () => void;

  push(events: AgentEvent[]): void {
    if (this.closed) return;
    this.items.push(...events);
    this.wake?.();
  }

  /** `drop`: throw away what was not read yet (the user stopped the agent). */
  end(drop = false): void {
    this.closed = true;
    if (drop) this.items = [];
    this.wake?.();
  }

  async *read(): AsyncGenerator<AgentEvent> {
    for (;;) {
      for (let ev = this.items.shift(); ev; ev = this.items.shift()) yield ev;
      if (this.closed) return;
      await new Promise<void>((resolve) => { this.wake = resolve; });
    }
  }
}

/** Starts an interactive Codex session with the MobPilot MCP server and guides: the same events as a Claude one. */
export async function startCodexAgent(config: AgentConfig, opts: StartOptions, runner: ProcessRunner = spawnCodex): Promise<AgentSession> {
  const { guideIndex } = await ensureAgentWorkspace(config.workspaceDir, config.extraSkillsDir);
  const vars = { ...config.mcpEnv, ...opts.sessionEnv, MOBPILOT_HARNESS: 'codex' };
  const shown = Object.fromEntries(Object.entries(vars).filter(([k]) => !SECRET_VARS.includes(k)));
  const secret = Object.fromEntries(Object.entries(vars).filter(([k]) => SECRET_VARS.includes(k)));

  const out = new EventQueue();
  let model = opts.model ?? config.model;
  /** The model Codex runs the conversation on, as far as MobPilot knows: the thread's, then the one each new turn named. */
  let running: string | undefined;
  /** The account's own default model, once known; asked for at most once. */
  let accountDefault: string | undefined;
  let askedDefault = false;
  let threadId: string | undefined;
  let events: CodexEvents | undefined;
  let over = false;

  // An added account runs in its own folder (CODEX_HOME), without the PC's keys.
  const handle = runner(config.codexBin ?? 'codex', CODEX_ARGS, '', { cwd: config.workspaceDir, env: { ...accountEnv('codex', process.env, config.account), ...secret } });
  const close = (problem?: string): void => {
    if (over) return;
    over = true;
    if (problem) out.push([{ kind: 'error', message: problem }]);
    out.end();
    // Codex ends by itself once its input closes, also when a launcher (npm's codex.cmd) stands between us.
    handle.endInput();
    handle.kill();
  };

  const codex = new CodexClient(handle, {
    onMessage: (m) => {
      if (over) return;
      if (m.id !== undefined) { answer(m, m.id); return; }
      const problem = strangeTools(m) ?? escaped(m);
      if (problem) { close(problem); return; }
      if (events) out.push(events.take(m));
    },
    onEnd: (error) => close(error ?? (!threadId || events?.turnId ? 'Codex stopped before it finished.' : undefined)),
  });

  /** Codex waits for an answer to everything it asks, so nothing may go unanswered. MobPilot's agents never need any of it. */
  const answer = (m: CodexMessage, id: string | number): void => {
    if (m.method === 'mcpServer/elicitation/request') codex.answer(id, { action: 'decline', content: null });
    else if (m.method.endsWith('requestApproval')) codex.answer(id, { decision: 'decline' });
    else codex.refuse(id, 'MobPilot does not support this.');
  };

  const open = async (): Promise<void> => {
    const { version } = await openCodex(codex);
    const old = versionProblem(version);
    if (old) throw new CodexError(old);
    if (await signInProblem(codex)) {
      // The account can't go on: the session moves the conversation to the next account, if there is one.
      out.push([{ kind: 'limit', signedOut: true }]);
      throw new CodexError(config.account ? ACCOUNT_SIGNED_OUT : NOT_SIGNED_IN);
    }
    const settings = threadSettings({
      model,
      cwd: config.workspaceDir,
      instructions: codexInstructions(guideIndex),
      mcp: { command: config.mcpRuntimeCommand ?? 'node', args: [config.mcpServerPath], env: shown, envVars: SECRET_VARS },
      otherServers: await otherServers(codex),
    });
    const opened = opts.resume
      ? await resume(codex, opts.resume, settings, () => over)
      : await codex.request('thread/start', { ...settings, ...NO_ENVIRONMENT, serviceName: 'mobpilot' });
    const thread = isObj(opened['thread']) ? opened['thread']['id'] : undefined;
    if (typeof thread !== 'string') throw new CodexError('Codex did not open a conversation.');
    threadId = thread;
    running = typeof opened['model'] === 'string' && opened['model'] ? opened['model'] : undefined;
    // Started without a model of MobPilot's: Codex chose the account's default.
    if (!model && !opts.resume) [accountDefault, askedDefault] = [running, true];
    // The cost follows the model that runs, also when that is Codex's default.
    events = new CodexEvents({ threadId: thread, resumed: Boolean(opts.resume), model: () => running ?? model });
    out.push([{
      kind: 'init', claudeSessionId: thread,
      ...(running ? { model: running } : {}),
      mcpServers: [{ name: MCP_SERVER_NAME, status: 'connected' }],
    }]);
  };

  /** One message to the agent: into the turn it is working on, or as its next one. */
  const deliver = async (text: string): Promise<void> => {
    if (over || !threadId) return;
    const input = [{ type: 'text', text }];
    const turn = events?.turnId;
    // Fails when that turn has just ended; then the message starts the next one.
    if (turn && await codex.request('turn/steer', { threadId, input, expectedTurnId: turn }).then(() => true, () => false)) return;
    let want = model;
    // A model a turn names stays on for the turns after it: going back to Codex's default means naming the default.
    if (!want && running !== undefined && running !== accountDefault) {
      if (!askedDefault) [accountDefault, askedDefault] = [await defaultModel(codex), true];
      want = accountDefault;
    }
    await codex.request('turn/start', { threadId, input, ...NO_ENVIRONMENT, ...(want ? { model: want } : {}) });
    // Said the way Claude Code says it, so the conversation shows where the agent moved to another model.
    if (want && want !== running) {
      running = want;
      out.push([{ kind: 'init', claudeSessionId: threadId, model: want }]);
    }
  };

  // Messages go one after another, the first as soon as the conversation is open.
  let sending = open().catch((e: unknown) => close(openProblem(e as Error)));
  const say = (text: string): void => {
    sending = sending.then(() => deliver(text)).catch((e: unknown) => {
      // Codex refused this message (a model the account can't use…): the conversation itself goes on.
      if (!over) out.push([{ kind: 'result', isError: true, summary: (e as Error).message }]);
    });
  };
  say(opts.prompt);

  async function* read(): AsyncGenerator<AgentEvent> {
    try {
      yield* out.read();
    } finally {
      close();
    }
  }

  /** Shrinks the conversation (checked against Codex 0.177: it runs as a turn with a contextCompaction item). */
  const compact = (): void => {
    sending = sending.then(async () => {
      if (over || !threadId) return;
      events?.expectCompaction();
      await codex.request('thread/compact/start', { threadId });
    }).catch((e: unknown) => {
      if (!over) out.push([{ kind: 'result', isError: true, summary: (e as Error).message }]);
    });
  };

  return {
    events: read(),
    reply: say,
    compact,
    setModel: (next) => { model = next || undefined; },
    stop: () => {
      over = true;
      out.end(true);
      handle.endInput();
      handle.kill();
    },
  };
}

/** The model Codex uses for this account when none is named; undefined when Codex doesn't say. */
async function defaultModel(codex: CodexClient): Promise<string | undefined> {
  const { data } = await codex.request('model/list', { limit: 100, includeHidden: false });
  const found = Array.isArray(data) ? data.filter(isObj).find((m) => m['isDefault'] === true) : undefined;
  const id = found?.['model'] ?? found?.['id'];
  return typeof id === 'string' && id ? id : undefined;
}

/** The tool servers in the user's own Codex settings: their names, so that they can be switched off for MobPilot's agents. */
async function otherServers(codex: CodexClient): Promise<string[]> {
  const { config } = await codex.request('config/read', { includeLayers: false });
  const servers = isObj(config) ? config['mcp_servers'] : undefined;
  return isObj(servers) ? Object.keys(servers).filter((name) => name !== MCP_SERVER_NAME) : [];
}

/**
 * Agents read documents and pages that other people wrote, so they must have no tools besides MobPilot's: another
 * server that starts all the same (one that a plugin brings, say) ends the session. So does losing MobPilot's own.
 */
function strangeTools({ method, params }: CodexMessage): string | undefined {
  if (method !== 'mcpServer/startupStatus/updated') return undefined;
  const name = String(params['name'] ?? '');
  if (name === MCP_SERVER_NAME) return params['status'] === 'failed' ? toolsMissing(String(params['error'] ?? 'failed')) : undefined;
  return params['status'] === 'starting' || params['status'] === 'ready'
    ? `Codex also loaded its own tools "${name}", which MobPilot's agents must not have, so the session was stopped. Remove "${name}" in the Codex app, or choose a Claude model for this agent in Settings → Agent.`
    : undefined;
}

/**
 * Something only a shell, file editing, web search or a sub-agent does, done all the same: this Codex did not take
 * them away, so the session stops at once. A refused or failed attempt doesn't count (the model may try out of habit).
 */
export function escaped({ method, params }: CodexMessage): string | undefined {
  if (method !== 'item/completed' || !isObj(params['item'])) return undefined;
  const { type, status } = params['item'];
  const ran = ((type === 'commandExecution' || type === 'fileChange') && status === 'completed')
    || type === 'webSearch' || type === 'imageGeneration' || type === 'collabAgentToolCall' || type === 'subAgentActivity';
  return ran
    ? `Codex let the agent use something MobPilot's agents must not have (${String(type)}), so the session was stopped. Update Codex, or choose a Claude model for this agent in Settings → Agent.`
    : undefined;
}

/**
 * Carries a conversation on. The process that had it may still be letting it go. MobPilot's conversations are
 * listed in the Codex app's history too, and one archived there (to tidy that list) is brought back first:
 * Codex carries on no archived conversation. Checked against codex 0.177.
 */
async function resume(codex: CodexClient, id: string, settings: Obj, over: () => boolean): Promise<Obj> {
  const until = Date.now() + RESUME_WAIT_MS;
  let unarchived = false;
  for (;;) {
    try {
      return await codex.request('thread/resume', { ...settings, threadId: id, excludeTurns: true });
    } catch (e) {
      if (!unarchived && ARCHIVED.test((e as Error).message)) {
        unarchived = true;
        await codex.request('thread/unarchive', { threadId: id }).catch(() => { throw new CodexError(CONVERSATION_ARCHIVED); });
        continue;
      }
      const inUse = /active writer/i.test((e as Error).message);
      if (!inUse || over()) throw e;
      if (Date.now() > until) throw new CodexError('This conversation is open in another Codex window. Close it there, then send your message again.');
      await sleep(500);
    }
  }
}

/** Codex no longer has the conversation (its history was cleared, or the session began on another PC). */
export const CONVERSATION_GONE =
  'Codex no longer has this conversation on this PC, so the agent cannot carry on with it. Start a new session: saved test cases, bugs, scripts and the agent\'s project notes carry over.';

/** Codex's answer when the conversation is archived: "session <id> is archived. Run `codex unarchive <id>` …". */
const ARCHIVED = /\bis archived\b/i;

/** The conversation is archived in the Codex app, and Codex would not bring it back. */
export const CONVERSATION_ARCHIVED =
  'This conversation is archived in Codex, and Codex would not bring it back. Unarchive it in the Codex app, then send your message again.';

/** Why the conversation could not be opened, for the user. */
export function openProblem(e: Error): string {
  if (/no rollout found/i.test(e.message)) return CONVERSATION_GONE;
  if (ARCHIVED.test(e.message)) return CONVERSATION_ARCHIVED;
  const tools = /required MCP servers failed to initialize: (.*)/is.exec(e.message)?.[1];
  return tools ? toolsMissing(tools.trim().slice(0, 200)) : e.message;
}
