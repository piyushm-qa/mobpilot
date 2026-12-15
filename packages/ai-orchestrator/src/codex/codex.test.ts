import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CODEX_MODELS, type AgentEvent } from '@mobpilot/shared';
import type { ProcessRunner } from '../process';
import { startAgent, toolsMissing, type AgentConfig, type AgentSession, type StartOptions } from '../session';
import { checkCodex } from './check';
import { MIN_CODEX_VERSION, NOT_SIGNED_IN, versionProblem, type Obj } from './protocol';
import { CONVERSATION_ARCHIVED, CONVERSATION_GONE, escaped } from './session';
import { fakeCodex, type FakeCodexOptions } from './testing';

const TOKEN = 'secret-token-0123456789';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'mp-codex-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); });

const config = (over: Partial<AgentConfig> = {}): AgentConfig => ({
  harness: 'codex', claudeBin: 'claude', codexBin: 'C:/Codex/codex.exe',
  mcpServerPath: '/app/bundle.mjs', mcpRuntimeCommand: '/app/electron.exe',
  mcpEnv: { MOBPILOT_API: 'http://127.0.0.1:8686', MOBPILOT_TOKEN: TOKEN, ELECTRON_RUN_AS_NODE: '1' },
  workspaceDir: dir,
  ...over,
});

/** Reads a session's events as they come. */
function watch(s: AgentSession) {
  const list: AgentEvent[] = [];
  let ended = false;
  let wake: (() => void) | undefined;
  void (async () => {
    for await (const e of s.events) { list.push(e); wake?.(); }
    ended = true;
    wake?.();
  })();
  const next = (): Promise<void> => new Promise((r) => { wake = r; });
  return {
    list,
    /** Waits for the `n`th event that matches. */
    async until(match: (e: AgentEvent) => boolean, n = 1): Promise<AgentEvent> {
      for (;;) {
        const found = list.filter(match)[n - 1];
        if (found) return found;
        if (ended) throw new Error(`The session ended without it: ${JSON.stringify(list)}`);
        await next();
      }
    },
    /** Waits until the session is over, and gives all its events. */
    async end(): Promise<AgentEvent[]> {
      while (!ended) await next();
      return list;
    },
  };
}

async function start(options: FakeCodexOptions = {}, opts: Partial<StartOptions> = {}) {
  const fake = fakeCodex(options);
  const s = await startAgent(config(), { prompt: 'Check the login', sessionEnv: { MOBPILOT_PROJECT_ID: 'p1', MOBPILOT_SESSION_ID: 's1' }, ...opts }, fake.runner);
  return { s, seen: watch(s), proc: fake.procs[0]! };
}

const kind = (k: AgentEvent['kind']) => (e: AgentEvent): boolean => e.kind === k;
const T = { threadId: 'thr-1' };
/** Something the agent says: once it is seen, everything Codex said before it was read too. */
const saying = (text: string, threadId = 'thr-1') => ['item/agentMessage/delta', { threadId, itemId: 'm1', delta: text }] as const;

describe('A Codex agent', () => {
  it("starts with MobPilot's tools only: no shell, files, web or approvals, and the user's own tool servers off", async () => {
    const { s, seen, proc } = await start({ servers: { github: { command: 'gh-mcp' }, mobpilot: { command: 'old' } } }, { model: 'gpt-6.2-sol' });
    await seen.until(kind('init'));
    const turn = await proc.waitFor('turn/start');

    expect([proc.command, proc.args, proc.cwd]).toEqual(['C:/Codex/codex.exe', ['app-server'], dir]);
    expect(proc.methods()).toEqual(['initialize', 'initialized', 'account/read', 'config/read', 'thread/start', 'turn/start']);
    expect(proc.request('initialize')).toMatchObject({ capabilities: { experimentalApi: true } });
    // Asking whether someone is signed in must not renew the sign-in over the network.
    expect(proc.request('account/read')).toEqual({ refreshToken: false });

    const thread = proc.request('thread/start');
    expect(thread).toMatchObject({ model: 'gpt-6.2-sol', cwd: dir, approvalPolicy: 'never', sandbox: 'read-only', environments: [], serviceName: 'mobpilot' });
    const cfg = thread['config'] as Obj;
    expect(cfg['mcp_servers']).toEqual({
      github: { enabled: false },
      mobpilot: expect.objectContaining({
        command: '/app/electron.exe', args: ['/app/bundle.mjs'], enabled: true, required: true, env_vars: ['MOBPILOT_TOKEN'],
        env: { MOBPILOT_API: 'http://127.0.0.1:8686', ELECTRON_RUN_AS_NODE: '1', MOBPILOT_PROJECT_ID: 'p1', MOBPILOT_SESSION_ID: 's1', MOBPILOT_HARNESS: 'codex' },
      }),
    });
    expect(cfg).toMatchObject({
      web_search: 'disabled', 'features.shell_tool': false, 'features.view_image': false, 'features.image_generation': false,
      'features.multi_agent': false, 'features.apps': false, 'features.plugins': false, 'features.hooks': false, 'agents.enabled': false,
    });
    expect(String(thread['developerInstructions'])).toContain('mcp__mobpilot__read_file');
    expect(turn).toEqual({ threadId: 'thr-1', input: [{ type: 'text', text: 'Check the login' }], environments: [], model: 'gpt-6.2-sol' });
    s.stop();
  });

  it("keeps MobPilot's key out of every message: only the Codex process has it", async () => {
    const { s, proc } = await start();
    await proc.waitFor('turn/start');
    expect(proc.env['MOBPILOT_TOKEN']).toBe(TOKEN);
    expect(JSON.stringify(proc.sent)).not.toContain(TOKEN);
    s.stop();
  });

  it("turns what Codex says into MobPilot's events, with the turn's own tokens and cost", async () => {
    const { s, seen, proc } = await start({}, { model: 'gpt-6.2-sol' });
    await proc.waitFor('turn/start');
    const shot = { type: 'mcpToolCall', id: 'call-1', server: 'mobpilot', tool: 'screenshot', arguments: { deviceId: 'd1' } };
    proc.emit('item/started', { ...T, item: shot });
    proc.emit('item/completed', { ...T, item: { ...shot, status: 'completed', result: { content: [{ type: 'text', text: 'The login screen' }, { type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' }] } } });
    proc.emit('turn/plan/updated', { ...T, turnId: 'turn-1', plan: [{ step: 'Open the app', status: 'completed' }, { step: 'Log in', status: 'inProgress' }, { step: 'Check the cart', status: 'pending' }] });
    proc.emit('item/completed', { ...T, item: { type: 'reasoning', id: 'r1', summary: ['Checking the login form'] } });
    proc.emit('item/agentMessage/delta', { ...T, itemId: 'msg-1', delta: 'Logged ' });
    proc.emit('item/completed', { ...T, item: { type: 'agentMessage', id: 'msg-1', text: 'Logged in.' } });
    // 5,000 input tokens, of which 4,000 were read again from the cache, and 100 output.
    const usage = { inputTokens: 5000, cachedInputTokens: 4000, outputTokens: 100 };
    proc.emit('thread/tokenUsage/updated', { ...T, turnId: 'turn-1', tokenUsage: { total: usage, last: usage } });
    proc.emit('turn/completed', { ...T, turn: { id: 'turn-1', status: 'completed', durationMs: 1200 } });
    await seen.until(kind('result'));

    expect(seen.list).toEqual([
      { kind: 'init', claudeSessionId: 'thr-1', model: 'gpt-6.2-sol', mcpServers: [{ name: 'mobpilot', status: 'connected' }] },
      { kind: 'tool_use', toolUseId: 'call-1', toolName: 'mcp__mobpilot__screenshot', input: { deviceId: 'd1' } },
      { kind: 'tool_result', toolUseId: 'call-1', isError: false, text: 'The login screen', images: [{ data: 'iVBORw0KGgo=', mimeType: 'image/png' }] },
      { kind: 'todos', todos: [{ content: 'Open the app', status: 'completed' }, { content: 'Log in', status: 'in_progress' }, { content: 'Check the cart', status: 'pending' }] },
      { kind: 'thinking', text: 'Checking the login form' },
      { kind: 'text_delta', text: 'Logged ', messageId: 'msg-1' },
      { kind: 'text', text: 'Logged in.', messageId: 'msg-1' },
      // $2 per million new input, $0.10 re-read and $10 output: 1,000 × 2 + 4,000 × 0.1 + 100 × 10 = $0.0034.
      { kind: 'result', isError: false, summary: 'Logged in.', durationMs: 1200, turnCostUsd: 0.0034, tokens: { input: 1000, output: 100, cacheRead: 4000, cacheWrite: 0 } },
    ]);
    s.stop();
  });

  it('shows the tokens of a model MobPilot has no price for, and no made-up cost', async () => {
    const { s, seen, proc } = await start({}, { model: 'gpt-7-nova' });
    await proc.waitFor('turn/start');
    const usage = { inputTokens: 300, outputTokens: 20 };
    proc.emit('thread/tokenUsage/updated', { ...T, turnId: 'turn-1', tokenUsage: { total: usage, last: usage } });
    proc.emit('turn/completed', { ...T, turn: { id: 'turn-1', status: 'completed' } });
    expect(await seen.until(kind('result'))).toEqual({ kind: 'result', isError: false, summary: '', tokens: { input: 300, output: 20, cacheRead: 0, cacheWrite: 0 } });
    s.stop();
  });

  it('says a failed tool call failed, with the reason Codex gives', async () => {
    const { s, seen, proc } = await start();
    await proc.waitFor('turn/start');
    proc.emit('item/completed', { ...T, item: { type: 'mcpToolCall', id: 'c2', server: 'mobpilot', tool: 'tap', status: 'failed', error: { message: 'tool call timed out' } } });
    expect(await seen.until(kind('tool_result'))).toEqual({ kind: 'tool_result', toolUseId: 'c2', isError: true, text: 'tool call timed out' });
    s.stop();
  });

  it('puts a message sent during a turn into that turn, and starts the next turn on the model chosen meanwhile', async () => {
    const models = [{ id: 'gpt-6.2-sol', model: 'gpt-6.2-sol', isDefault: true }, { id: 'gpt-6-luna', model: 'gpt-6-luna', isDefault: false }];
    const { s, seen, proc } = await start({ models }, { model: 'gpt-6.2-sol' });
    await proc.waitFor('turn/start');
    proc.emit(...saying('Opening the app'));
    await seen.until(kind('text_delta'));

    s.reply('Also check the cart');
    expect(await proc.waitFor('turn/steer')).toEqual({ threadId: 'thr-1', input: [{ type: 'text', text: 'Also check the cart' }], expectedTurnId: 'turn-1' });
    proc.emit('turn/completed', { ...T, turn: { id: 'turn-1', status: 'completed' } });
    await seen.until(kind('result'));

    s.setModel!('gpt-6-luna');
    s.reply('Now the sign-up');
    expect(await proc.waitFor('turn/start', 2)).toEqual({ threadId: 'thr-1', input: [{ type: 'text', text: 'Now the sign-up' }], environments: [], model: 'gpt-6-luna' });
    // Said like Claude Code says it, so the conversation marks the switch.
    expect(await seen.until(kind('init'), 2)).toEqual({ kind: 'init', claudeSessionId: 'thr-1', model: 'gpt-6-luna' });
    proc.emit('turn/completed', { ...T, turn: { id: 'turn-2', status: 'completed' } });
    await seen.until(kind('result'), 2);

    // Back to Codex's own default: a model a turn names stays on, so the default has to be named.
    s.setModel!('');
    s.reply('And the logout');
    expect((await proc.waitFor('turn/start', 3))['model']).toBe('gpt-6.2-sol');
    expect(await seen.until(kind('init'), 3)).toEqual({ kind: 'init', claudeSessionId: 'thr-1', model: 'gpt-6.2-sol' });
    proc.emit('turn/completed', { ...T, turn: { id: 'turn-3', status: 'completed' } });
    await seen.until(kind('result'), 3);
    // On the default now: nothing more to name, and Codex was asked for its default once.
    s.reply('Thanks');
    expect(await proc.waitFor('turn/start', 4)).not.toHaveProperty('model');
    expect(proc.count('model/list')).toBe(1);
    expect(proc.count('turn/steer')).toBe(1);
    expect(seen.list.filter(kind('init'))).toHaveLength(3);
    s.stop();
  });

  it("counts the cost of a conversation left on Codex's default, at the price of the model Codex chose", async () => {
    const { s, seen, proc } = await start();
    expect(await proc.waitFor('turn/start')).not.toHaveProperty('model');
    expect(await seen.until(kind('init'))).toMatchObject({ model: 'gpt-6.2-sol' });
    const usage = { inputTokens: 1000, outputTokens: 100 };
    proc.emit('thread/tokenUsage/updated', { ...T, turnId: 'turn-1', tokenUsage: { total: usage, last: usage } });
    proc.emit('turn/completed', { ...T, turn: { id: 'turn-1', status: 'completed' } });
    // 1,000 × $2 + 100 × $10 per million.
    expect(await seen.until(kind('result'))).toMatchObject({ turnCostUsd: 0.003 });
    expect(proc.count('model/list')).toBe(0);
    s.stop();
  });

  it('starts a new turn when the one it tried to add to had just ended', async () => {
    const { s, seen, proc } = await start({ answers: { 'turn/steer': () => new Error('no active turn to steer') } });
    await proc.waitFor('turn/start');
    proc.emit(...saying('Opening the app'));
    await seen.until(kind('text_delta'));
    s.reply('And the logout');
    await proc.waitFor('turn/steer');
    expect((await proc.waitFor('turn/start', 2))['input']).toEqual([{ type: 'text', text: 'And the logout' }]);
    expect(seen.list.filter(kind('result'))).toEqual([]);
    s.stop();
  });

  it('ends a turn Codex refused with its reason, and the conversation goes on', async () => {
    let turns = 0;
    const { s, seen, proc } = await start(
      { answers: { 'turn/start': () => (++turns === 1 ? new Error('The gpt-6.2-astra model is not available on your plan.') : undefined) } },
      { model: 'gpt-6.2-astra' },
    );
    expect(await seen.until(kind('result'))).toEqual({ kind: 'result', isError: true, summary: 'The gpt-6.2-astra model is not available on your plan.' });
    s.setModel!('gpt-6.2-sol');
    s.reply('Try again');
    expect((await proc.waitFor('turn/start', 2))['model']).toBe('gpt-6.2-sol');
    expect(seen.list.filter(kind('error'))).toEqual([]);
    s.stop();
  });

  it('answers everything Codex asks, and approves nothing', async () => {
    const { s, seen, proc } = await start();
    await proc.waitFor('turn/start');
    await seen.until(kind('init'));
    proc.emit('item/commandExecution/requestApproval', { ...T, command: 'del /s C:\\' }, 'a1');
    proc.emit('item/fileChange/requestApproval', T, 'a2');
    proc.emit('mcpServer/elicitation/request', { ...T, message: 'Sign in to GitHub?' }, 'a3');
    proc.emit('item/tool/requestUserInput', T, 'a4');
    expect(await proc.answerTo('a1')).toEqual({ id: 'a1', result: { decision: 'decline' } });
    expect(await proc.answerTo('a2')).toEqual({ id: 'a2', result: { decision: 'decline' } });
    expect(await proc.answerTo('a3')).toEqual({ id: 'a3', result: { action: 'decline', content: null } });
    expect(await proc.answerTo('a4')).toEqual({ id: 'a4', error: { code: -32601, message: 'MobPilot does not support this.' } });
    expect(seen.list.map((e) => e.kind)).toEqual(['init']);
    s.stop();
  });

  it('Stop closes its input and stops Codex, and nothing more is said or sent', async () => {
    const { s, seen, proc } = await start();
    await proc.waitFor('turn/start');
    s.stop();
    const events = await seen.end();
    expect([proc.inputEnded, proc.killed]).toEqual([true, true]);
    expect(events.filter(kind('error'))).toEqual([]);
    s.reply('Are you there?');
    await new Promise((r) => setTimeout(r, 20));
    expect(proc.count('turn/start') + proc.count('turn/steer')).toBe(1);
  });

  it('says so when Codex stops in the middle of a turn, and not when it stops between turns', async () => {
    const mid = await start();
    await mid.proc.waitFor('turn/start');
    mid.proc.emit(...saying('Opening the app'));
    await mid.seen.until(kind('text_delta'));
    mid.proc.crash();
    expect((await mid.seen.end()).at(-1)).toEqual({ kind: 'error', message: 'Codex stopped before it finished.' });

    const crashed = await start();
    await crashed.proc.waitFor('turn/start');
    crashed.proc.crash('thread panicked at core/src/codex.rs');
    expect((await crashed.seen.end()).at(-1)).toEqual({ kind: 'error', message: 'thread panicked at core/src/codex.rs' });

    const between = await start();
    await between.proc.waitFor('turn/start');
    between.proc.emit('turn/completed', { ...T, turn: { id: 'turn-1', status: 'completed' } });
    await between.seen.until(kind('result'));
    between.proc.crash();
    expect((await between.seen.end()).filter(kind('error'))).toEqual([]);
  });

  it('says so when Codex is not signed in, and opens no conversation', async () => {
    const { seen, proc } = await start({ account: null });
    // The limit event tells the session the account can't go on, so it may move the conversation to another account.
    expect(await seen.end()).toEqual([{ kind: 'limit', signedOut: true }, { kind: 'error', message: NOT_SIGNED_IN }]);
    expect(proc.methods()).toEqual(['initialize', 'initialized', 'account/read']);
    expect(proc.inputEnded).toBe(true);
  });

  it('runs nothing on a Codex too old to keep the agent off the PC, or one whose version it cannot read', async () => {
    for (const [userAgent, why] of [
      ['mobpilot/0.173.9 (Windows 10.0.19045; x86_64)', /^Codex 0\.173\.9 is older than 0\.174\.0/],
      ['mobpilot', /^MobPilot could not tell which version of Codex this is/],
    ] as const) {
      const { seen, proc } = await start({ userAgent });
      const events = await seen.end();
      expect(events, userAgent).toEqual([{ kind: 'error', message: expect.stringMatching(why) }]);
      expect(proc.methods(), userAgent).toEqual(['initialize', 'initialized']);
    }
  });

  it("stops the session when Codex starts tool servers of its own, or loses MobPilot's", async () => {
    for (const [status, why] of [
      [{ name: 'github', status: 'starting' }, expect.stringMatching(/^Codex also loaded its own tools "github"/)],
      [{ name: 'figma', status: 'ready' }, expect.stringMatching(/^Codex also loaded its own tools "figma"/)],
      [{ name: 'mobpilot', status: 'failed', error: 'spawn ENOENT' }, toolsMissing('spawn ENOENT')],
    ] as const) {
      const { seen, proc } = await start();
      await proc.waitFor('turn/start');
      proc.emit('mcpServer/startupStatus/updated', status);
      expect((await seen.end()).at(-1), status.name).toEqual({ kind: 'error', message: why });
      expect(proc.killed).toBe(true);
    }
  });

  it("goes on when one of the user's own tool servers did not start", async () => {
    const { s, seen, proc } = await start();
    await proc.waitFor('turn/start');
    proc.emit('mcpServer/startupStatus/updated', { name: 'github', status: 'failed', error: 'no token' });
    proc.emit(...saying('Opening the app'));
    await seen.until(kind('text_delta'));
    expect(proc.killed).toBe(false);
    s.stop();
  });

  it('stops the session at once when Codex lets the agent run a command', async () => {
    const { seen, proc } = await start();
    await proc.waitFor('turn/start');
    proc.emit('item/completed', { ...T, item: { type: 'commandExecution', id: 'x1', command: 'dir', status: 'completed' } });
    expect((await seen.end()).at(-1)).toEqual({ kind: 'error', message: expect.stringMatching(/must not have \(commandExecution\)/) });
    expect(proc.killed).toBe(true);
  });

  it('carries a conversation on with the same settings, waiting while another window lets it go', async () => {
    let tries = 0;
    const { s, seen, proc } = await start(
      { answers: { 'thread/resume': () => (++tries < 3 ? new Error('thread thr-old has an active writer') : undefined) } },
      { resume: 'thr-old', model: 'gpt-6.2-sol' },
    );
    expect(await seen.until(kind('init'))).toMatchObject({ claudeSessionId: 'thr-old' });
    expect(proc.count('thread/resume')).toBe(3);
    expect(proc.count('thread/start')).toBe(0);
    expect((await proc.waitFor('turn/start'))['threadId']).toBe('thr-old');

    // Only what this turn adds counts: the conversation's totals start where it had got to.
    const R = { threadId: 'thr-old' };
    proc.emit('thread/tokenUsage/updated', { ...R, turnId: 'turn-old', tokenUsage: { total: { inputTokens: 90_000, cachedInputTokens: 80_000, outputTokens: 3000 } } });
    proc.emit('thread/tokenUsage/updated', { ...R, turnId: 'turn-1', tokenUsage: { total: { inputTokens: 95_000, cachedInputTokens: 84_000, outputTokens: 3100 }, last: { inputTokens: 5000, cachedInputTokens: 4000, outputTokens: 100 } } });
    proc.emit('turn/completed', { ...R, turn: { id: 'turn-1', status: 'completed' } });
    expect(await seen.until(kind('result'))).toMatchObject({ turnCostUsd: 0.0034, tokens: { input: 1000, output: 100, cacheRead: 4000, cacheWrite: 0 } });

    // The same settings as a new conversation's, so a resumed agent has the same tools and limits.
    const fresh = await start({}, { model: 'gpt-6.2-sol' });
    const { environments, serviceName, ...started } = await fresh.proc.waitFor('thread/start');
    const { threadId, excludeTurns, ...resumed } = proc.request('thread/resume', 3);
    expect([environments, serviceName, threadId, excludeTurns]).toEqual([[], 'mobpilot', 'thr-old', true]);
    expect(resumed).toEqual(started);
    s.stop();
    fresh.s.stop();
  });

  it('explains when Codex no longer has the conversation', async () => {
    const { seen } = await start({ answers: { 'thread/resume': () => new Error('no rollout found for thread id thr-gone') } }, { resume: 'thr-gone' });
    expect(await seen.end()).toEqual([{ kind: 'error', message: CONVERSATION_GONE }]);
  });

  // Codex 0.177's own words for a conversation archived in the Codex app.
  const archivedError = () => new Error('session thr-old is archived. Run `codex unarchive thr-old` to unarchive it first.');

  it('carries on a conversation archived in the Codex app, bringing it back there first', async () => {
    let archived = true;
    const { s, seen, proc } = await start({ answers: {
      'thread/resume': () => (archived ? archivedError() : undefined),
      'thread/unarchive': (p) => { archived = false; return { thread: { id: p['threadId'] } }; },
    } }, { resume: 'thr-old' });
    expect(await seen.until(kind('init'))).toMatchObject({ claudeSessionId: 'thr-old' });
    expect(proc.request('thread/unarchive', 1)).toEqual({ threadId: 'thr-old' });
    expect([proc.count('thread/unarchive'), proc.count('thread/resume'), proc.count('thread/start')]).toEqual([1, 2, 0]);
    expect((await proc.waitFor('turn/start'))['threadId']).toBe('thr-old');
    s.stop();
  });

  it('says in plain words when Codex will not bring an archived conversation back, and asks only once', async () => {
    const refused = await start({ answers: { 'thread/resume': archivedError, 'thread/unarchive': () => new Error('could not unarchive') } }, { resume: 'thr-old' });
    expect(await refused.seen.end()).toEqual([{ kind: 'error', message: CONVERSATION_ARCHIVED }]);
    expect(refused.proc.count('turn/start')).toBe(0);

    // Brought back, yet still refused: no second try, no loop.
    const still = await start({ answers: { 'thread/resume': archivedError, 'thread/unarchive': () => ({}) } }, { resume: 'thr-old' });
    expect(await still.seen.end()).toEqual([{ kind: 'error', message: CONVERSATION_ARCHIVED }]);
    expect([still.proc.count('thread/unarchive'), still.proc.count('thread/resume')]).toEqual([1, 2]);
  });

  it("stops before the model answers when MobPilot's tools could not start", async () => {
    const { seen, proc } = await start({ answers: { 'thread/start': () => new Error('required MCP servers failed to initialize: mobpilot: connection closed') } });
    expect(await seen.end()).toEqual([{ kind: 'error', message: toolsMissing('mobpilot: connection closed') }]);
    expect(proc.count('turn/start')).toBe(0);
  });

  it('says so when Codex is not installed', async () => {
    const error = 'Codex not found ("codex"). Install Codex or set its path in Settings → Agent.';
    let command = '';
    const missing: ProcessRunner = (cmd) => {
      command = cmd;
      return { lines: (async function* () { /* nothing */ })(), send: () => {}, endInput: () => {}, kill: () => {}, exited: Promise.resolve({ code: null, error }) };
    };
    const s = await startAgent(config({ codexBin: undefined }), { prompt: 'Hi', sessionEnv: {} }, missing);
    expect(await watch(s).end()).toEqual([{ kind: 'error', message: error }]);
    expect(command).toBe('codex');
  });
});

describe('escaped', () => {
  const done = (item: Obj) => escaped({ method: 'item/completed', params: { ...T, item } });

  it('catches a command, file change, web search, picture or sub-agent that ran', () => {
    for (const item of [
      { type: 'commandExecution', status: 'completed' }, { type: 'fileChange', status: 'completed' }, { type: 'webSearch' },
      { type: 'imageGeneration' }, { type: 'collabAgentToolCall' }, { type: 'subAgentActivity' },
    ]) expect(done(item), item.type).toMatch(/^Codex let the agent use something MobPilot's agents must not have/);
  });

  it('lets a refused or failed attempt pass, and MobPilot\'s own tools', () => {
    for (const item of [
      { type: 'commandExecution', status: 'declined' }, { type: 'commandExecution', status: 'failed' }, { type: 'fileChange', status: 'declined' },
      { type: 'mcpToolCall', status: 'completed' }, { type: 'agentMessage', text: 'Done' }, { type: 'reasoning' },
    ]) expect(done(item), JSON.stringify(item)).toBeUndefined();
    expect(escaped({ method: 'item/started', params: { ...T, item: { type: 'commandExecution', status: 'inProgress' } } })).toBeUndefined();
  });
});

describe('versionProblem', () => {
  it(`accepts ${MIN_CODEX_VERSION} and newer, and refuses older or unreadable versions`, () => {
    for (const ok of ['0.174.0', '0.177.0-alpha.2.1', '0.180.3', '1.0.0']) expect(versionProblem(ok), ok).toBeUndefined();
    for (const bad of ['0.173.9', '0.99.0', '0.17.40', 'abc', undefined]) expect(versionProblem(bad), String(bad)).toMatch(/Update Codex, then try again\.$/);
  });
});

describe('checkCodex', () => {
  const known = (id: string) => {
    const { name, summary, price, recommended } = CODEX_MODELS.find((m) => m.id === id)!;
    return { id, name, summary, price, ...(recommended ? { recommended } : {}) };
  };

  it("reads the version, the sign-in and the models, in MobPilot's order with new ones last", async () => {
    const fake = fakeCodex({ models: [{ model: 'gpt-7-nova', description: 'The newest model' }, { model: 'gpt-6.2-sol' }, { id: 'gpt-6-luna' }, { model: 'gpt-6.2-sol' }] });
    expect(await checkCodex('C:/Codex/codex.exe', { cwd: dir, runner: fake.runner })).toEqual({
      ready: true, signedIn: true, detail: 'Signed in', version: '0.177.0-alpha.2.1',
      models: [known('gpt-6-luna'), known('gpt-6.2-sol'), { id: 'gpt-7-nova', name: 'GPT-7 Nova', summary: 'The newest model' }],
      account: { method: 'chatgpt', plan: 'ChatGPT Plus' },
    });
    const proc = fake.procs[0]!;
    expect(proc.methods()).toEqual(['initialize', 'initialized', 'account/read', 'model/list']);
    expect(proc.request('model/list')).toEqual({ limit: 100, includeHidden: false });
    expect([proc.inputEnded, proc.killed]).toEqual([true, true]);
  });

  it('is not ready when Codex is not signed in, too old, not installed or silent', async () => {
    expect(await checkCodex('codex', { cwd: dir, runner: fakeCodex({ account: null }).runner }))
      .toEqual({ ready: false, signedIn: false, detail: NOT_SIGNED_IN, version: '0.177.0-alpha.2.1', models: [] });
    expect(await checkCodex('codex', { cwd: dir, runner: fakeCodex({ userAgent: 'mobpilot/0.170.0 (Windows)' }).runner }))
      .toEqual({ ready: false, detail: expect.stringMatching(/^Codex 0\.170\.0 is older than/), version: '0.170.0', models: [] });

    const error = 'Codex not found ("codex"). Install Codex or set its path in Settings → Agent.';
    const missing: ProcessRunner = () => ({ lines: (async function* () { /* nothing */ })(), send: () => {}, endInput: () => {}, kill: () => {}, exited: Promise.resolve({ code: null, error }) });
    expect(await checkCodex('codex', { cwd: dir, runner: missing })).toEqual({ ready: false, detail: error, models: [] });

    const silent = fakeCodex({ silent: true });
    expect(await checkCodex('codex', { cwd: dir, runner: silent.runner, timeoutMs: 50 })).toEqual({ ready: false, detail: 'Codex did not answer.', models: [] });
    expect(silent.procs[0]!.killed).toBe(true);
  });
});

describe('checkCodex for an account', () => {
  it("reads who is signed in and how much of the limits is used, in the account's own folder", async () => {
    const fake = fakeCodex({
      account: { type: 'chatgpt', email: 'qa@example.com', planType: 'pro' },
      answers: { 'account/rateLimits/read': () => ({ rateLimits: { primary: { usedPercent: 42, windowDurationMins: 300, resetsAt: 1_765_702_440 }, secondary: { usedPercent: 7, windowDurationMins: 10_080 } } }) },
    });
    const check = await checkCodex('codex', { cwd: dir, runner: fake.runner, usage: true, env: { CODEX_HOME: 'D:\\acc\\codex-1' } });
    expect(check).toMatchObject({
      ready: true, account: { method: 'chatgpt', email: 'qa@example.com', plan: 'ChatGPT Pro' },
      usage: [{ what: '5-hour limit', usedPercent: 42, resetsAt: new Date(1_765_702_440_000).toISOString() }, { what: 'Weekly limit', usedPercent: 7 }],
    });
    expect(fake.procs[0]!.env['CODEX_HOME']).toBe('D:\\acc\\codex-1');
  });

  it('says an API key account is signed in with a key, and asks no usage for it', async () => {
    const fake = fakeCodex({ account: { type: 'apiKey' } });
    expect(await checkCodex('codex', { cwd: dir, runner: fake.runner, usage: true })).toMatchObject({ ready: true, account: { method: 'api-key', plan: 'API key' } });
    expect(fake.procs[0]!.count('account/rateLimits/read')).toBe(0);
  });
});

describe('A Codex conversation and its context window', () => {
  const big = { inputTokens: 300_000, cachedInputTokens: 250_000, outputTokens: 500 };

  it('reports the window with each turn, and shrinks the conversation when MobPilot asks', async () => {
    const { s, seen, proc } = await start({}, { model: 'gpt-6.2-sol' });
    await proc.waitFor('turn/start');
    proc.emit('thread/tokenUsage/updated', { ...T, turnId: 'turn-1', tokenUsage: { total: big, last: big, modelContextWindow: 475_000 } });
    proc.emit('turn/completed', { ...T, turn: { id: 'turn-1', status: 'completed' } });
    expect(await seen.until(kind('result'))).toMatchObject({ isError: false, contextWindow: 475_000 });

    s.compact!();
    expect(await proc.waitFor('thread/compact/start')).toEqual({ threadId: 'thr-1' });
    // As Codex 0.177 does it: a turn with a contextCompaction item.
    proc.emit('turn/started', { ...T, turn: { id: 'turn-2' } });
    proc.emit('item/started', { ...T, item: { type: 'contextCompaction', id: 'c1' } });
    proc.emit('item/completed', { ...T, item: { type: 'contextCompaction', id: 'c1' } });
    proc.emit('turn/completed', { ...T, turn: { id: 'turn-2', status: 'completed' } });
    await seen.until(kind('result'), 2);
    expect(seen.list.filter(kind('compacted'))).toEqual([{ kind: 'compacted', before: 300_000 }]);
    s.stop();
  });

  it('marks the shrinking Codex does by itself, and a turn the model refused as too long', async () => {
    const { s, seen, proc } = await start({}, { model: 'gpt-6.2-sol' });
    await proc.waitFor('turn/start');
    proc.emit('thread/tokenUsage/updated', { ...T, turnId: 'turn-1', tokenUsage: { total: big, last: big, modelContextWindow: 258_400 } });
    proc.emit('item/completed', { ...T, item: { type: 'contextCompaction', id: 'c1' } });
    proc.emit('turn/completed', { ...T, turn: { id: 'turn-1', status: 'failed', error: {
      message: "Codex ran out of room in the model's context window. Start a new thread or clear earlier history before retrying.",
      codexErrorInfo: 'contextWindowExceeded',
    } } });
    const result = await seen.until(kind('result'));
    expect(seen.list.filter(kind('compacted'))).toEqual([{ kind: 'compacted', before: 300_000, auto: true }]);
    expect(result).toMatchObject({ isError: true, tooLong: true, contextWindow: 258_400 });
    // Not the account's fault: no limit.
    expect(seen.list.filter(kind('limit'))).toEqual([]);
    s.stop();
  });

  it('does not call a turn that failed for another reason too long', async () => {
    const { s, seen, proc } = await start({}, { model: 'gpt-6.2-sol' });
    await proc.waitFor('turn/start');
    proc.emit('turn/completed', { ...T, turn: { id: 'turn-1', status: 'failed', error: { message: 'Something broke', codexErrorInfo: 'internalServerError' } } });
    expect(await seen.until(kind('result'))).not.toHaveProperty('tooLong');
    s.stop();
  });
});
