import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdbClient, DeviceEngine } from '@mobpilot/core-engine';
import type { ProcessRunner } from '@mobpilot/ai-orchestrator';
import { fakeCodex, type FakeCodexProc } from '@mobpilot/ai-orchestrator/src/codex/testing';
import type { AgentHarnesses, Session, StoredEvent, TestCase } from '@mobpilot/shared';
import { createServer, type MobPilotServer } from './server';

// A whole API and several agents per test: the first agent of a run took 19 s on a busy 4-thread PC at low priority.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const TOKEN = 'secret-token-0123456789';
const H = { 'x-mobpilot-token': TOKEN };
type Obj = Record<string, unknown>;

/** One Claude CLI process the fake started: its arguments, what it was sent, and whether it was stopped. */
interface Proc { args: string[]; sent: string[]; killed: boolean; release?: () => void }
let procs: Proc[];
/** Set to make the next Claude process fail to start (its program is missing). */
let failNext: boolean;

/**
 * Like the real CLI in stream-json mode: reports the model it runs on at init, answers each message with
 * a result and stays alive between turns. A message containing "[hold]" keeps its turn open until released.
 * Like a real process, it takes a moment to exit after it is stopped.
 */
const fakeClaude: ProcessRunner = (_cmd, args, stdin) => {
  if (failNext) { failNext = false; throw new Error('claude: command not found'); }
  const proc: Proc = { args, sent: [], killed: false };
  procs.push(proc);
  const queue: string[] = [];
  let wake = (): void => {};
  let exited = false;
  const push = (line: string): void => { queue.push(line); wake(); };
  const result = JSON.stringify({ type: 'result', is_error: false, result: 'ok' });
  const turn = (line: string): void => {
    proc.sent.push(line);
    const text = String((JSON.parse(line) as { message: { content: string } }).message.content);
    if (text.includes('[hold]')) proc.release = () => push(result);
    else push(result);
  };
  const i = args.indexOf('--model');
  push(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'claude-1', model: i >= 0 ? args[i + 1] : 'claude-default' }));
  turn(stdin);
  async function* lines(): AsyncGenerator<string> {
    while (!exited) {
      if (queue.length) yield queue.shift()!;
      else await new Promise<void>((r) => { wake = r; });
    }
  }
  return {
    lines: lines(),
    send: (l) => turn(l),
    endInput: () => {},
    kill: () => { proc.killed = true; setTimeout(() => { exited = true; wake(); }, 20); },
    exited: Promise.resolve({ code: 0 }),
  };
};

/** Codex (`codex app-server`), fake; replaced in a test to make it, say, signed out. */
let codex: ReturnType<typeof fakeCodex>;
const runner: ProcessRunner = (cmd, args, stdin, opts) => (args[0] === 'app-server' ? codex.runner : fakeClaude)(cmd, args, stdin, opts);
/** A Codex process that runs an agent (it has MobPilot's key), not one that only checks Codex. */
const isAgent = (p: FakeCodexProc): boolean => p.env['MOBPILOT_TOKEN'] !== undefined;
const codexAgents = (): FakeCodexProc[] => codex.procs.filter(isAgent);

let dir: string;
let srv: MobPilotServer;
beforeEach(async () => {
  procs = [];
  failNext = false;
  codex = fakeCodex();
  dir = await mkdtemp(join(tmpdir(), 'mp-model-'));
  srv = await createServer({
    workspaceRoot: join(dir, 'ws'), token: TOKEN, apiBaseUrl: 'http://127.0.0.1:0',
    engine: new DeviceEngine(new AdbClient(async () => Buffer.from('List of devices attached\n'))),
    watchIntervalMs: 60_000, runtime: { runtimeDir: join(dir, 'rt'), nodeBin: process.execPath },
    agent: { mcpServerPath: '/x.mjs', mcpRuntimeCommand: process.execPath, defaultClaudeBin: 'claude' },
    agentRunner: runner,
  });
});
afterEach(async () => {
  srv.ctx.agents.stopAll();
  await srv.app.close();
  // A stopped fake process takes a moment to exit, and its last events are still being written.
  await srv.ctx.agents.settled();
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

async function call<T = Obj>(method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown): Promise<{ status: number; body: T }> {
  const r = await srv.app.inject({ method, url: `/api/v1${url}`, headers: H, ...(payload !== undefined ? { payload: payload as object } : {}) });
  return { status: r.statusCode, body: (r.body ? r.json() : null) as T };
}
const putSettings = (patch: Obj) => call<Obj & { error?: string }>('PUT', '/settings', patch);
const settingsAgents = async () => (await call<{ agents?: Obj }>('GET', '/settings')).body.agents ?? {};
const project = async (extra: Obj = {}): Promise<string> =>
  (await call<{ id: string }>('POST', '/projects', { name: 'Shop', platform: 'web', startUrl: 'https://shop.example.com', ...extra })).body.id;
const startSession = (pid: string, mode = 'chat', goal = 'Check the login') =>
  call<Session & { error?: string }>('POST', `/projects/${pid}/sessions`, { mode, goal });
const send = (pid: string, sid: string, text: string) => call<{ error?: string }>('POST', `/projects/${pid}/sessions/${sid}/messages`, { text });
const stop = (pid: string, sid: string) => call('POST', `/projects/${pid}/sessions/${sid}/stop`);
const setSessionModel = (pid: string, sid: string, model: string) => call<Session & { error?: string }>('PUT', `/projects/${pid}/sessions/${sid}/model`, { model });
const sessionOf = async (pid: string, sid: string) =>
  (await call<{ session: Session; events: (StoredEvent & Obj)[] }>('GET', `/projects/${pid}/sessions/${sid}`)).body;
async function waitFor(check: () => boolean | Promise<boolean>): Promise<void> {
  for (let i = 0; i < 200; i++) { if (await check()) return; await new Promise((r) => setTimeout(r, 10)); }
  throw new Error('timed out');
}
const statusIs = (pid: string, sid: string, status: string) => async () => (await sessionOf(pid, sid)).session.status === status;
const modelArg = (p: Proc): string | undefined => (p.args.includes('--model') ? p.args[p.args.indexOf('--model') + 1] : undefined);
const codexChoice = (model = 'gpt-6.2-sol') => ({ harness: 'codex', model });

/** A chat on Claude Code whose first turn is over. */
async function startChat(): Promise<{ pid: string; sid: string }> {
  const pid = await project();
  const s = (await startSession(pid)).body;
  await waitFor(statusIs(pid, s.id, 'done'));
  return { pid, sid: s.id };
}

describe('Which model each agent starts on', () => {
  it('starts each agent on its own default: Opus, and Sonnet for writing scripts', async () => {
    const chat = (await startSession(await project())).body;
    const scripts = (await startSession(await project(), 'generate', 'Write the login script')).body;
    expect(procs.map(modelArg)).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5']);
    expect(chat).toMatchObject({ harness: 'claude', model: 'claude-opus-5-5' });
    expect(scripts).toMatchObject({ harness: 'claude', model: 'claude-sonnet-5-5' });
  });

  it("keeps the one model earlier versions had for every agent, and gives an agent's own choice to that agent only", async () => {
    expect((await putSettings({ agentModel: 'claude-haiku-5-5', agents: { chat: { harness: 'claude', model: 'claude-fable-5-2' } } })).status).toBe(200);
    await startSession(await project());
    await startSession(await project(), 'kickoff', 'Plan the testing');
    expect(procs.map(modelArg)).toEqual(['claude-fable-5-2', 'claude-haiku-5-5']);

    // null puts an agent back on its default: here still the model earlier versions had for all.
    await putSettings({ agents: { chat: null } });
    expect(await settingsAgents()).toEqual({});
    await startSession(await project());
    await putSettings({ agentModel: '' });
    await startSession(await project());
    expect(procs.slice(2).map(modelArg)).toEqual(['claude-haiku-5-5', 'claude-opus-5-5']);
  });

  it('refuses a choice an agent cannot run on, and a value the program could read as a flag', async () => {
    for (const ok of ['claude-opus-5-5', 'sonnet', 'claude-sonnet-5-5[1m]', '']) expect((await putSettings({ agentModel: ok })).status, ok).toBe(200);
    for (const bad of ['--dangerously-skip-permissions', '-p', 'opus 5', 'opus;calc', 'x'.repeat(101)]) expect((await putSettings({ agentModel: bad })).status, bad).toBe(400);
    for (const agents of [
      { helper: codexChoice() },
      { chat: { harness: 'claude', model: 'gpt-6.2-sol' } },
      { chat: codexChoice('claude-opus-5-5') },
      { chat: codexChoice('--full-auto') },
      { chat: { harness: 'gemini', model: 'x' } },
      { boss: { harness: 'claude', model: 'claude-opus-5-5' } },
      { chat: { ...codexChoice(), sandbox: 'danger-full-access' } },
      { kickoff: codexChoice(), helper: codexChoice() },
    ]) expect((await putSettings({ agents })).status, JSON.stringify(agents)).toBe(400);
    expect(await settingsAgents()).toEqual({});

    expect((await putSettings({ agents: { chat: codexChoice(), explore: codexChoice('') } })).status).toBe(200);
    expect(await settingsAgents()).toEqual({ chat: codexChoice(), explore: codexChoice('') });
    // One agent at a time: the others keep their choice.
    await putSettings({ agents: { chat: null } });
    expect(await settingsAgents()).toEqual({ explore: codexChoice('') });
  });
});

describe('Switching model in a conversation', () => {
  it('keeps the same process while the model is unchanged', async () => {
    const { pid, sid } = await startChat();
    await send(pid, sid, 'Now the sign-up');
    await waitFor(async () => procs[0]!.sent.length === 2 && (await sessionOf(pid, sid)).session.status === 'done');
    expect(procs).toHaveLength(1);
  });

  it("moves one conversation to another model from its next message, and leaves the agent's default alone", async () => {
    const { pid, sid } = await startChat();
    expect((await setSessionModel(pid, sid, 'claude-sonnet-5-5')).body).toMatchObject({ harness: 'claude', model: 'claude-sonnet-5-5' });
    await send(pid, sid, 'Retest the coupon bug [hold]');
    await waitFor(() => procs.length === 2);
    const [old, next] = procs as [Proc, Proc];
    expect(old.killed).toBe(true);
    expect(modelArg(next)).toBe('claude-sonnet-5-5');
    expect(next.args.slice(next.args.indexOf('--resume'), next.args.indexOf('--resume') + 2)).toEqual(['--resume', 'claude-1']);
    expect(next.sent[0]).toContain('Retest the coupon bug');

    // The old process ending does not mark the session finished while the new one works.
    await new Promise((r) => setTimeout(r, 50));
    expect((await sessionOf(pid, sid)).session.status).toBe('running');
    next.release!();
    await waitFor(statusIs(pid, sid, 'done'));
    // The conversation records the model each process ran on, so the switch shows in the timeline.
    expect((await sessionOf(pid, sid)).events.filter((e) => e.kind === 'init').map((e) => e['model'])).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5']);

    await startChat();
    expect(modelArg(procs[2]!)).toBe('claude-opus-5-5');
  });

  it('never switches in the middle of a turn: a message while the agent works goes to the running process', async () => {
    const { pid, sid } = await startChat();
    await send(pid, sid, 'Explore checkout [hold]');
    await waitFor(statusIs(pid, sid, 'running'));
    await setSessionModel(pid, sid, 'claude-fable-5-2');
    await send(pid, sid, 'Include the gift card step');
    expect(procs).toHaveLength(1);
    expect(procs[0]!.sent.at(-1)).toContain('Include the gift card step');
    // Once the turn is over, the next message moves to the new model.
    procs[0]!.release!();
    await waitFor(statusIs(pid, sid, 'done'));
    await send(pid, sid, 'Summarise');
    await waitFor(() => procs.length === 2);
    expect(modelArg(procs[1]!)).toBe('claude-fable-5-2');
  });

  it("leaves conversations that already started on their own program and model when the agent's default changes", async () => {
    const { pid, sid } = await startChat();
    await putSettings({ agents: { chat: { harness: 'claude', model: 'claude-fable-5-2' } } });
    await send(pid, sid, 'Now the sign-up');
    await waitFor(async () => procs[0]!.sent.length === 2 && (await sessionOf(pid, sid)).session.status === 'done');
    expect(procs).toHaveLength(1);

    await putSettings({ agents: { chat: codexChoice() } });
    await stop(pid, sid);
    await send(pid, sid, 'Carry on');
    await waitFor(() => procs.length === 2);
    expect(modelArg(procs[1]!)).toBe('claude-opus-5-5');
    expect(codexAgents()).toHaveLength(0);
  });

  it('marks a model of the other program for the next message, and refuses a value the program could read as a flag', async () => {
    const { pid, sid } = await startChat();
    // The conversation moves with its next message: until then it stays where it is.
    expect((await setSessionModel(pid, sid, 'gpt-6.2-sol')).body).toMatchObject({ harness: 'claude', model: 'claude-opus-5-5', handoverTo: { harness: 'codex', model: 'gpt-6.2-sol' } });
    expect((await setSessionModel(pid, sid, '--model')).status).toBe(400);
    // A model of its own program again: nothing moves.
    const back = (await setSessionModel(pid, sid, '')).body;
    expect(back).toMatchObject({ harness: 'claude', model: '' });
    expect(back).not.toHaveProperty('handoverTo');
    // A model that names no program, with the program said.
    expect((await call<Session>('PUT', `/projects/${pid}/sessions/${sid}/model`, { model: '', harness: 'codex' })).body).toMatchObject({ handoverTo: { harness: 'codex', model: '' } });
    expect((await call<Session & { error?: string }>('PUT', `/projects/${pid}/sessions/${sid}/model`, { model: 'gpt-6.2-sol', harness: 'claude' })).body.error).toBe('gpt-6.2-sol runs on Codex, not on Claude Code.');
  });

  it('carries conversations from before models were saved on with Claude Code, on the Claude model their agent has', async () => {
    const { pid, sid } = await startChat();
    // Saved by an earlier version: neither the program nor the model is on it.
    await srv.ctx.store.sessions.update(pid, sid, ({ harness: _h, model: _m, ...rest }) => rest);
    await stop(pid, sid);
    await putSettings({ agentModel: 'claude-haiku-5-5', agents: { chat: codexChoice() } });
    await send(pid, sid, 'Carry on');
    await waitFor(() => procs.length === 2);
    expect(modelArg(procs[1]!)).toBe('claude-haiku-5-5');
    expect(procs[1]!.args).toContain('--resume');
    expect(codexAgents()).toHaveLength(0);
  });
});

describe('Codex agents', () => {
  const T = { threadId: 'thr-1' };
  const endTurn = (p: FakeCodexProc, id = 'turn-1') => p.emit('turn/completed', { ...T, turn: { id, status: 'completed' } });

  it('run on Codex once the user chose it, and keep their program and model on the session', async () => {
    await putSettings({ agents: { explore: codexChoice() } });
    const pid = await project();
    const s = (await startSession(pid, 'explore', 'Find what to test in checkout')).body;
    expect(s).toMatchObject({ harness: 'codex', model: 'gpt-6.2-sol', status: 'running' });
    expect(procs).toHaveLength(0);
    const [agent, ...more] = codexAgents();
    expect(more).toHaveLength(0);
    const turn = await agent!.waitFor('turn/start');
    const thread = agent!.request('thread/start');
    expect(thread).toMatchObject({ model: 'gpt-6.2-sol', environments: [], approvalPolicy: 'never', sandbox: 'read-only' });
    expect(((thread['config'] as Obj)['mcp_servers'] as Record<string, Obj>)['mobpilot']!['env'])
      .toMatchObject({ MOBPILOT_PROJECT_ID: pid, MOBPILOT_SESSION_ID: s.id, MOBPILOT_MODE: 'explore', MOBPILOT_HARNESS: 'codex' });
    expect((turn['input'] as { text: string }[])[0]!.text).toContain('Find what to test in checkout');
    expect(agent!.env['MOBPILOT_TOKEN']).toBe(TOKEN);
    expect(JSON.stringify(agent!.sent)).not.toContain(TOKEN);

    agent!.emit('item/completed', { ...T, item: { type: 'agentMessage', id: 'm1', text: 'Checkout has four steps.' } });
    endTurn(agent!);
    await waitFor(statusIs(pid, s.id, 'done'));
    const { session, events } = await sessionOf(pid, s.id);
    expect(session).toMatchObject({ harness: 'codex', model: 'gpt-6.2-sol', claudeSessionId: 'thr-1' });
    expect(events.find((e) => e.kind === 'init')).toMatchObject({ model: 'gpt-6.2-sol' });
    expect(events.find((e) => e.kind === 'text')).toMatchObject({ text: 'Checkout has four steps.' });
  });

  it("carries a conversation on from MobPilot's own record when Codex no longer has it", async () => {
    await putSettings({ agents: { chat: codexChoice() } });
    const pid = await project();
    const s = (await startSession(pid)).body;
    const agent = codexAgents()[0]!;
    await agent.waitFor('turn/start');
    agent.emit('item/completed', { ...T, item: { type: 'agentMessage', id: 'm1', text: 'The cart badge counts items.' } });
    endTurn(agent);
    await waitFor(statusIs(pid, s.id, 'done'));
    await stop(pid, s.id);
    await waitFor(statusIs(pid, s.id, 'stopped'));

    // Codex's history was cleared: it can't open the thread any more.
    codex = fakeCodex({ answers: { 'thread/resume': () => new Error('no rollout found for thread id thr-1') } });
    expect((await send(pid, s.id, 'Now remove items')).status).toBe(200);
    await waitFor(() => codexAgents().some((p) => p.count('thread/start') > 0));
    const fresh = codexAgents().find((p) => p.count('thread/start') > 0)!;
    const text = ((await fresh.waitFor('turn/start'))['input'] as { text: string }[])[0]!.text;
    expect(text).toContain('Now remove items');
    expect(text).toContain('The cart badge counts items.');
    const { events } = await sessionOf(pid, s.id);
    expect(events.some((e) => e.kind === 'handover' && e.why === 'gone' && !e.pending)).toBe(true);
    expect(events.some((e) => e.kind === 'error')).toBe(false);
  });

  it("switches a Codex conversation's model from its next turn, in the same process", async () => {
    await putSettings({ agents: { chat: codexChoice() } });
    const pid = await project();
    const s = (await startSession(pid)).body;
    const agent = codexAgents()[0]!;
    await agent.waitFor('turn/start');
    endTurn(agent);
    await waitFor(statusIs(pid, s.id, 'done'));

    expect((await setSessionModel(pid, s.id, 'claude-opus-5-5')).body).toMatchObject({ harness: 'codex', handoverTo: { harness: 'claude', model: 'claude-opus-5-5' } });
    const luna = (await setSessionModel(pid, s.id, 'gpt-6-luna')).body;
    expect(luna).toMatchObject({ harness: 'codex', model: 'gpt-6-luna' });
    expect(luna).not.toHaveProperty('handoverTo');
    await send(pid, s.id, 'Now the sign-up');
    expect(await agent.waitFor('turn/start', 2)).toMatchObject({ model: 'gpt-6-luna', input: [{ type: 'text', text: 'Now the sign-up' }] });
    expect(codexAgents()).toHaveLength(1);
    expect(agent.killed).toBe(false);
    // Ends the turn, so nothing is still being saved when the test's folder goes.
    endTurn(agent, 'turn-2');
    await waitFor(statusIs(pid, s.id, 'done'));
  });

  it('start nothing while Codex is not ready, say why, and leave nothing behind', async () => {
    codex = fakeCodex({ account: null });
    await putSettings({ agents: { chat: codexChoice(), regenerate: codexChoice(), member: codexChoice() } });
    const pid = await project();
    const chat = await startSession(pid);
    expect(chat.status).toBe(503);
    expect(chat.body.error).toMatch(/^Codex is not signed in\./);
    expect((await call<Session[]>('GET', `/projects/${pid}/sessions`)).body).toEqual([]);

    // Regenerate deletes the old cases first: they come back.
    await call('POST', `/projects/${pid}/testcases`, { cases: [{ title: 'Valid login', steps: ['Open the app'], expected: 'Home is shown' }] });
    const before = (await call<TestCase[]>('GET', `/projects/${pid}/testcases`)).body;
    expect((await call('POST', `/projects/${pid}/testcases/regenerate`, {})).status).toBe(503);
    expect((await call<TestCase[]>('GET', `/projects/${pid}/testcases`)).body).toEqual(before);
    expect((await call('GET', `/projects/${pid}/testcases/regeneration`)).body).toBeNull();

    // A team run checks its agents before it saves anything.
    const portals = await project({ startUrl: undefined, webUrls: [{ kind: 'web', url: 'https://shop.example.com' }, { kind: 'admin', url: 'https://admin.shop.example.com' }] });
    const team = await call<{ error: string }>('POST', `/projects/${portals}/sessions`, { mode: 'kickoff', goal: 'Release 2.3', team: { surfaces: ['web-app', 'admin-panel'] } });
    expect(team.status).toBe(503);
    expect((await call<Session[]>('GET', `/projects/${portals}/sessions`)).body).toEqual([]);
    expect([procs.length, codexAgents().length]).toEqual([0, 0]);

    // Signing in counts at once: "not ready" is not kept.
    codex = fakeCodex();
    expect((await startSession(pid)).status).toBe(200);
    expect(codexAgents()).toHaveLength(1);
  });

  it('say why when Codex was signed out since it was last checked', async () => {
    await putSettings({ agents: { chat: codexChoice() } });
    const pid = await project();
    const s = (await startSession(pid)).body;
    const first = codexAgents()[0]!;
    await first.waitFor('turn/start');
    endTurn(first);
    await waitFor(statusIs(pid, s.id, 'done'));
    await stop(pid, s.id);

    codex = fakeCodex({ account: null });
    expect((await send(pid, s.id, 'Carry on')).status).toBe(200);
    await waitFor(statusIs(pid, s.id, 'error'));
    expect((await sessionOf(pid, s.id)).events).toContainEqual(expect.objectContaining({ kind: 'error', message: expect.stringMatching(/^Codex is not signed in\./) }));
    expect(codexAgents()[0]!.count('thread/resume')).toBe(0);
  });
});

describe('An agent that cannot start', () => {
  it('shows as failed with the reason, and frees the portal for the next agent', async () => {
    const { pid, sid } = await startChat();
    await stop(pid, sid);
    failNext = true;
    expect((await send(pid, sid, 'Carry on')).status).toBeGreaterThanOrEqual(400);
    const { session, events } = await sessionOf(pid, sid);
    expect(session.status).toBe('error');
    expect(events).toContainEqual(expect.objectContaining({ kind: 'error', message: 'claude: command not found' }));
    expect((await startSession(pid)).status).toBe(200);
  });
});

describe('Settings → Agent: the programs', () => {
  it('reports both programs and the models the Codex account can use, and asks again when asked or a path changes', async () => {
    codex = fakeCodex({ models: [{ model: 'gpt-6.2-sol' }, { model: 'gpt-6-luna' }] });
    // A path with no Claude Code there: this test never runs the real one.
    const noClaude = join(dir, 'no-claude.exe');
    await putSettings({ claudeBin: noClaude });
    const r = await call<AgentHarnesses>('GET', '/agents/models');
    expect(r.status).toBe(200);
    expect(r.body.claude).toEqual({ ready: false, detail: 'Not found. Install Claude Code, or set its path below.', path: noClaude });
    expect(r.body.codex).toMatchObject({ ready: true, detail: 'Signed in', version: '0.177.0-alpha.2.1', path: 'codex' });
    expect(r.body.codex.models.map((m) => m.id)).toEqual(['gpt-6-luna', 'gpt-6.2-sol']);
    // The account is never shown or kept, only whether someone is signed in.
    expect(JSON.stringify(r.body.codex)).not.toMatch(/chatgpt|planType/i);

    // Kept for a minute: asking again starts no new Codex…
    await call('GET', '/agents/models');
    expect(codex.procs).toHaveLength(1);
    // …unless asked for a fresh answer, or its path changed.
    await call('GET', '/agents/models?fresh=1');
    expect(codex.procs).toHaveLength(2);
    await putSettings({ codexBin: 'D:/tools/codex.exe' });
    expect((await call<AgentHarnesses>('GET', '/agents/models')).body.codex.path).toBe('D:/tools/codex.exe');
    expect(codex.procs.map((p) => p.command)).toEqual(['codex', 'codex', 'D:/tools/codex.exe']);
  });
});
