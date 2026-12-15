import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AdbClient, DeviceEngine } from '@mobpilot/core-engine';
import type { ProcessRunner } from '@mobpilot/ai-orchestrator';
import type { AgentQuestion, RegenerationView, Session, TestCase } from '@mobpilot/shared';
import { createServer, type MobPilotServer } from './server';

const TOKEN = 'test-token';
const H = { 'x-mobpilot-token': TOKEN };
let dir: string;
let srv: MobPilotServer;
let prompts: string[];
let finishTurn: () => void = () => {};

/** A fake `claude`: it works until `finishTurn()`, then stays alive until it is stopped. */
const fakeClaude: ProcessRunner = (_cmd, _args, stdin) => {
  prompts.push((JSON.parse(stdin) as { message: { content: string } }).message.content);
  let dead = false;
  let release: () => void = () => {};
  const killed = new Promise<void>((r) => { release = r; });
  const turn = new Promise<void>((r) => { finishTurn = r; });
  async function* lines(): AsyncGenerator<string> {
    yield JSON.stringify({ type: 'system', subtype: 'init', session_id: 'claude-1' });
    await Promise.race([turn, killed]);
    if (dead) return;
    yield JSON.stringify({ type: 'result', is_error: false, result: 'ok' });
    await killed;
  }
  return { lines: lines(), send: () => {}, endInput: () => {}, kill: () => { dead = true; release(); }, exited: new Promise(() => {}) };
};

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mp-cases-'));
  prompts = [];
  srv = await createServer({
    workspaceRoot: dir, token: TOKEN, apiBaseUrl: 'http://127.0.0.1:0',
    engine: new DeviceEngine(new AdbClient(async () => Buffer.from('List of devices attached\n'))), watchIntervalMs: 60_000,
    runtime: { runtimeDir: join(dir, 'rt'), nodeBin: process.execPath },
    agent: { mcpServerPath: '/x.mjs', mcpRuntimeCommand: process.execPath, defaultClaudeBin: 'claude' },
    agentRunner: fakeClaude,
  });
});
afterEach(async () => {
  srv.ctx.agents.stopAll();
  await new Promise((r) => setTimeout(r, 150)); // the agents save that they stopped
  await srv.app.close();
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

const call = async <T = unknown>(method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: unknown): Promise<{ status: number; body: T }> => {
  const r = await srv.app.inject({ method, url: `/api/v1${url}`, headers: H, ...(payload !== undefined ? { payload: payload as object } : {}) });
  return { status: r.statusCode, body: (r.body ? r.json() : null) as T };
};

const project = async (): Promise<string> => (await call<{ id: string }>('POST', '/projects', { name: 'Shop', platform: 'web', startUrl: 'https://shop.test' })).body.id;
const start = async (pid: string, body: object): Promise<Session> => (await call<Session>('POST', `/projects/${pid}/sessions`, body)).body;
const tc = (module: string, title: string, extra: object = {}) => ({ module, title, steps: ['Open the page'], expected: 'It works', ...extra });
const list = async (pid: string): Promise<TestCase[]> => (await call<TestCase[]>('GET', `/projects/${pid}/testcases`)).body;
const save = (pid: string, sessionId: string, cases: object[]) => call<{ saved: string[]; text: string; error?: string }>('POST', '/mcp/testcases', { projectId: pid, sessionId, cases });
const propose = async (pid: string, sessionId: string, cases: object[], extra: object = {}): Promise<AgentQuestion> => {
  const { body } = await call<{ questionId: string }>('POST', '/mcp/cases/propose', { projectId: pid, sessionId, cases, ...extra });
  return (await call<AgentQuestion[]>('GET', `/projects/${pid}/sessions/${sessionId}/questions`)).body.find((q) => q.id === body.questionId)!;
};
const answer = (q: AgentQuestion, body: object) => call('POST', `/questions/${q.id}/answer`, body);
const answerOf = async (q: AgentQuestion): Promise<string> => (await call<{ text: string }>('GET', `/mcp/ask/${q.id}`)).body.text;

describe('the depth of a session', () => {
  it('reaches the agent, Standard when the user did not choose', async () => {
    const pid = await project();
    const s = await start(pid, { mode: 'explore', depth: 'smoke' });
    expect(prompts.at(-1)).toContain('- Depth: Smoke.');
    expect((await srv.ctx.store.sessions.get(pid, s.id)).depth).toBe('smoke');
    srv.ctx.agents.stopAll();
    await call('POST', `/projects/${pid}/sessions/${s.id}/stop`, {});
    await start(pid, { mode: 'kickoff' });
    expect(prompts.at(-1)).toContain('- Depth: Standard.');
    expect((await call('POST', `/projects/${pid}/sessions`, { mode: 'explore', depth: 'huge' })).status).toBe(400);
  });
});

describe('titles first', () => {
  it('saves nothing before the user approved the titles, then only those', async () => {
    const pid = await project();
    await call('POST', `/projects/${pid}/testcases`, { cases: [tc('LOGIN', 'Verify login is rejected for a wrong password')] });
    const { id: sid } = await start(pid, { mode: 'kickoff' });

    const early = await save(pid, sid, [tc('LOGIN', 'Verify a registered user can sign in')]);
    expect(early.status).toBe(422);
    expect(early.body.error).toContain('propose_test_cases');

    const q = await propose(pid, sid, [
      { title: 'Verify a registered user can sign in', module: 'LOGIN', priority: 'Critical', covers: 'SOW §3.1' },
      { title: 'Verify login is rejected with a wrong password', module: 'LOGIN' },
      { title: 'Verify the cart keeps its items after signing in', module: 'CART' },
      { title: 'Verify a coupon lowers the total', module: 'CART' },
    ], { leftOut: [{ what: 'Rotating the phone', why: 'This is a website' }] });
    expect(q).toMatchObject({ kind: 'cases', question: '4 test cases in 2 modules', cases: { leftOut: [{ what: 'Rotating the phone' }] } });
    expect(q.cases!.cases.map((c) => c.like)).toEqual([undefined, 'TC_LOGIN_001', undefined, undefined]);

    await answer(q, { selected: ['Approve'], approved: true, removed: ['c2', 'c4'] });
    const text = await answerOf(q);
    expect(text).toContain('APPROVED by the user: write 2 of the 4 test cases (LOGIN 1, CART 1)');
    expect(text).toContain('do not write them');
    expect(text).toContain('CART: Verify a coupon lowers the total');
    const ctx = (await call<{ casesToWrite: unknown }>('GET', `/mcp/context?projectId=${pid}&sessionId=${sid}`)).body;
    expect(ctx.casesToWrite).toEqual({ LOGIN: ['Verify a registered user can sign in'], CART: ['Verify the cart keeps its items after signing in'] });

    const r = await save(pid, sid, [
      tc('LOGIN', 'Verify that a registered user can sign in'), // a small rewording is fine
      tc('CART', 'Verify a coupon lowers the total'), // taken off by the user
      tc('LOGIN', 'Verify login is rejected for a wrong password'), // already there
    ]);
    expect(r.body.saved).toEqual(['TC_LOGIN_002']);
    expect(r.body.text).toContain('not on the list the user approved. Still to write in CART: "Verify the cart keeps its items after signing in"');
    expect(r.body.text).toContain('the same as TC_LOGIN_001');
    expect(r.body.text).toContain('1 approved title(s) still to write.');
    const last = await save(pid, sid, [tc('CART', 'Verify the cart keeps its items after signing in')]);
    expect(last.body.text).toContain('Every approved title is written.');
    // An approved title is written once; a saved case can be updated at any time.
    expect((await save(pid, sid, [tc('CART', 'Verify the cart keeps its items after signing in')])).body.saved).toEqual([]);
    expect((await save(pid, sid, [tc('CART', 'Verify the cart keeps its items', { code: 'TC_CART_001' })])).body.saved).toEqual(['TC_CART_001']);
    expect(await list(pid)).toHaveLength(3);
  });

  it('writes a title that looks like a saved case when the user keeps it on the list', async () => {
    const pid = await project();
    await call('POST', `/projects/${pid}/testcases`, { cases: [tc('LOGIN', 'Verify login is rejected for a wrong password')] });
    const { id: sid } = await start(pid, { mode: 'explore' });
    const q = await propose(pid, sid, [{ title: 'Verify login is rejected with a wrong password', module: 'LOGIN' }]);
    await answer(q, { selected: ['Approve'], approved: true });
    expect((await save(pid, sid, [tc('LOGIN', 'Verify login is rejected with a wrong password')])).body.saved).toEqual(['TC_LOGIN_002']);
  });

  it('sends the list back when the user asks for changes, or leaves nothing on it', async () => {
    const pid = await project();
    const { id: sid } = await start(pid, { mode: 'explore' });
    const titles = [{ title: 'Verify a registered user can sign in', module: 'LOGIN' }];
    const q = await propose(pid, sid, titles);
    await answer(q, { selected: ['Request changes'], approved: false, text: 'Add password reset' });
    expect(await answerOf(q)).toContain('CHANGES REQUESTED by the user: Add password reset');
    const none = await propose(pid, sid, titles);
    await answer(none, { selected: ['Approve'], approved: true, removed: ['c1'] });
    expect(await answerOf(none)).toContain('CHANGES REQUESTED');
    expect((await save(pid, sid, [tc('LOGIN', 'Verify a registered user can sign in')])).status).toBe(422);
  });

  it('does not ask for titles in a chat, and never checks what the user saves', async () => {
    const pid = await project();
    const { id: sid } = await start(pid, { mode: 'chat', goal: 'One more login case' });
    expect((await save(pid, sid, [tc('LOGIN', 'Verify a registered user can sign in')])).body.saved).toEqual(['TC_LOGIN_001']);
    expect((await save(pid, sid, [tc('LOGIN', 'Verify that a registered user can sign in')])).body.saved).toEqual([]);
    const byHand = await call<TestCase[]>('POST', `/projects/${pid}/testcases`, { cases: [tc('LOGIN', 'Verify a registered user can sign in')] });
    expect(byHand.body.map((c) => c.code)).toEqual(['TC_LOGIN_002']);
  });

  it('is one list for a team run: the lead proposes, the members write their modules', async () => {
    const pid = await project();
    const s = (role: 'lead' | 'member', title: string) => srv.ctx.store.createSession({ projectId: pid, title, mode: 'kickoff', status: 'running', role, parentId: 'team_1' });
    const lead = await s('lead', 'Lead'); const web = await s('member', 'Web'); const admin = await s('member', 'Admin');
    const ts = new Date().toISOString();
    await srv.ctx.store.teams.put({
      id: 'team_1', projectId: pid, title: 'Run', mode: 'kickoff', surfaces: ['web', 'admin'], leadId: lead.id, status: 'running', createdAt: ts, updatedAt: ts,
      members: [{ surface: 'web', sessionId: web.id, modules: ['CART'] }, { surface: 'admin', sessionId: admin.id, modules: ['ORDERS'] }],
    });
    const q = await propose(pid, lead.id, [{ title: 'Verify the cart total', module: 'CART' }, { title: 'Verify an admin can cancel an order', module: 'ORDERS' }]);
    await answer(q, { selected: ['Approve'], approved: true });
    const todo = async (sid: string) => (await call<{ casesToWrite?: unknown }>('GET', `/mcp/context?projectId=${pid}&sessionId=${sid}`)).body.casesToWrite;
    expect(await todo(web.id)).toEqual({ CART: ['Verify the cart total'] });
    expect(await todo(admin.id)).toEqual({ ORDERS: ['Verify an admin can cancel an order'] });
    const [a, b] = await Promise.all([save(pid, web.id, [tc('CART', 'Verify the cart total')]), save(pid, admin.id, [tc('ORDERS', 'Verify an admin can cancel an order')])]);
    expect([a!.body.saved, b!.body.saved]).toEqual([['TC_CART_001'], ['TC_ORDERS_001']]);
    expect(await todo(web.id)).toBeUndefined();
  });

  it('numbers cases saved at the same moment one after the other', async () => {
    const pid = await project();
    const titles = ['sign in', 'reset the password', 'sign out', 'change the email', 'close the account'];
    await Promise.all(titles.map((t) => call('POST', `/projects/${pid}/testcases`, { cases: [tc('LOGIN', `Verify a user can ${t}`)] })));
    expect((await list(pid)).map((c) => c.code).sort()).toEqual([1, 2, 3, 4, 5].map((n) => `TC_LOGIN_00${n}`));
  });
});

describe('blocked test cases', () => {
  const cases = ['sign in', 'reset the password', 'sign out', 'change the email'];
  const setup = async () => {
    const pid = await project();
    await call('POST', `/projects/${pid}/testcases`, { cases: cases.map((t) => tc('LOGIN', `Verify a user can ${t}`)) });
    const { id: sid } = await start(pid, { mode: 'chat', goal: 'Test' });
    const record = (n: number, body: object) => call<TestCase & { notice?: string; error?: string }>('PATCH', `/projects/${pid}/testcases/by-code/TC_LOGIN_00${n}`, { sessionId: sid, ...body });
    return { pid, record };
  };

  it('need a reason from the agent, which goes when the case is run', async () => {
    const { pid, record } = await setup();
    const bare = await record(1, { status: 'blocked', actual: 'No account' });
    expect(bare.status).toBe(422);
    expect(bare.body.error).toContain('blockedReason');
    expect((await record(1, { status: 'blocked', blockedReason: 'sign-in', actual: 'No account' })).body).toMatchObject({ status: 'blocked', blockedReason: 'sign-in' });
    expect((await record(1, { status: 'passed' })).body.blockedReason).toBeUndefined();
    // The user may mark a case blocked without saying why.
    expect((await call('PATCH', `/projects/${pid}/testcases/by-code/TC_LOGIN_002`, { status: 'blocked' })).status).toBe(200);
  });

  it('three in a row tell the agent to put the cause right; a bug in the way does not count', async () => {
    const { record } = await setup();
    expect((await record(1, { status: 'blocked', blockedReason: 'sign-in' })).body.notice).toBeUndefined();
    expect((await record(2, { status: 'blocked', blockedReason: 'bug' })).body.notice).toBeUndefined();
    expect((await record(3, { status: 'blocked', blockedReason: 'sign-in' })).body.notice).toBeUndefined();
    const third = await record(4, { status: 'blocked', blockedReason: 'data' });
    expect(third.body.notice).toContain('3 cases blocked in a row (sign-in needed, test data needed)');
    expect(third.body.notice).toContain('TC_LOGIN_001, TC_LOGIN_003, TC_LOGIN_004');
    await record(1, { status: 'passed' });
    expect((await record(3, { status: 'blocked', blockedReason: 'data' })).body.notice).toBeUndefined();
  });

  it('a failure of the agent\'s own tools is blocked; one of the app stays failed', async () => {
    const { record } = await setup();
    const tool = await record(1, { status: 'failed', actual: 'Appium could not start a session' });
    expect(tool.body).toMatchObject({ status: 'blocked', blockedReason: 'environment' });
    expect(tool.body.notice).toContain('Saved as blocked, not failed');
    const app = await record(2, { status: 'failed', actual: 'The app says not logged in after the correct OTP' });
    expect(app.body.status).toBe('failed');
    expect(app.body.notice).toBeUndefined();
  });
});

describe('cleaning up test cases', () => {
  const setup = async () => {
    const pid = await project();
    await call('POST', `/projects/${pid}/testcases`, { cases: [
      tc('LOGIN', 'Verify login is rejected for a wrong password'), tc('LOGIN', 'Verify login is rejected for an unknown email'),
      tc('LOGIN', 'Verify the login heading is spelled right'), tc('CART', 'Verify the cart total'), tc('CART', 'Verify the cart after rotating the phone'),
    ] });
    await call('POST', `/projects/${pid}/bugs`, { title: 'Heading reads "Lgoin"', testCaseCode: 'TC_LOGIN_003' });
    const started = await call<RegenerationView>('POST', `/projects/${pid}/testcases/cleanup`, { instructions: 'Focus on login' });
    const sid = started.body.session.id;
    const suggest = async (remove: object[]) => (await call<{ questionId?: string; text?: string }>('POST', '/mcp/cases/cleanup', { projectId: pid, sessionId: sid, remove })).body;
    const question = async () => (await call<AgentQuestion[]>('GET', `/projects/${pid}/sessions/${sid}/questions`)).body.at(-1)!;
    const view = async () => (await call<RegenerationView | null>('GET', `/projects/${pid}/testcases/regeneration`)).body;
    return { pid, sid, started, suggest, question, view };
  };
  const codes = async (pid: string) => (await list(pid)).map((c) => c.code).sort();
  const REMOVE = [
    { code: 'TC_LOGIN_002', into: 'TC_LOGIN_001', reason: 'Same message, only the input differs' },
    { code: 'TC_LOGIN_003', reason: 'Spelling is checked on every screen' },
    { code: 'TC_CART_002', reason: 'A phone cannot be rotated here' },
  ];

  it('removes only what the user ticked, keeps cases in use, and Restore brings everything back', async () => {
    const { pid, sid, started, suggest, question, view } = await setup();
    expect(started.status).toBe(200);
    expect(prompts.at(-1)).toContain('CLEAN UP TEST CASES');
    expect(prompts.at(-1)).toContain('Clean up the 5 test cases of this project: CART 2, LOGIN 3.');
    const before = await list(pid);
    await suggest(REMOVE);
    const q = await question();
    expect(q).toMatchObject({ kind: 'cleanup', question: 'Remove 2 of 5 test cases' });
    expect(q.cleanup!.items.map((i) => [i.code, i.into?.code, i.kept])).toEqual([
      ['TC_LOGIN_002', 'TC_LOGIN_001', undefined], ['TC_LOGIN_003', undefined, 'an open bug refers to it'], ['TC_CART_002', undefined, undefined],
    ]);
    // Nothing is removed before the user agrees.
    expect(await list(pid)).toHaveLength(5);

    await answer(q, { selected: ['Approve'], approved: true, removed: [q.cleanup!.items[2]!.id] });
    expect(await codes(pid)).toEqual(['TC_CART_001', 'TC_CART_002', 'TC_LOGIN_001', 'TC_LOGIN_003']);
    const text = await answerOf(q);
    expect(text).toContain('MobPilot removed 1 test case(s)');
    expect(text).toContain('TC_LOGIN_001, from TC_LOGIN_002');
    expect(text).toContain('TC_LOGIN_003 (an open bug refers to it)');

    // The agent may complete the case it merged into, but adds none.
    expect((await save(pid, sid, [tc('LOGIN', 'Verify login is rejected for a wrong password', { code: 'TC_LOGIN_001', testData: 'wrong password; unknown email', steps: ['Try each input'] })])).body.saved).toEqual(['TC_LOGIN_001']);
    expect((await save(pid, sid, [tc('LOGIN', 'Verify something new')])).body.saved).toEqual([]);

    finishTurn();
    await expect.poll(async () => (await view())?.regeneration.state).toBe('review');
    const v = (await view())!;
    expect(v.diff.deleted.map((c) => c.code)).toEqual(['TC_LOGIN_002']);
    expect(v.diff.changed?.map((c) => c.code)).toEqual(['TC_LOGIN_001']);
    // A result recorded in the meantime is not lost when the clean-up is undone.
    await call('PATCH', `/projects/${pid}/testcases/by-code/TC_CART_001`, { status: 'passed' });
    expect((await call('POST', `/projects/${pid}/testcases/regeneration/${v.regeneration.id}/restore`, {})).body).toMatchObject({ restored: 2 });
    const after = await list(pid);
    expect(after.map((c) => [c.code, c.title, c.steps]).sort()).toEqual(before.map((c) => [c.code, c.title, c.steps]).sort());
    expect(after.find((c) => c.code === 'TC_CART_001')!.status).toBe('passed');
  });

  it('leaves everything alone, with nothing to review, when the user says no', async () => {
    const { pid, suggest, question, view } = await setup();
    await suggest(REMOVE);
    const q = await question();
    await answer(q, { selected: ['Request changes'], approved: false });
    expect(await answerOf(q)).toContain('Nothing was removed.');
    expect(await list(pid)).toHaveLength(5);
    finishTurn();
    await expect.poll(view).toBeNull();
  });

  it('does not ask when there is nothing that may go, or outside a clean-up', async () => {
    const { pid, suggest } = await setup();
    const none = await suggest([{ code: 'TC_LOGIN_003', reason: 'x' }, { code: 'TC_NOPE_001', reason: 'x' }]);
    expect(none.questionId).toBeUndefined();
    expect(none.text).toContain('TC_LOGIN_003 (an open bug refers to it)');
    expect(none.text).toContain('No test case has the code TC_NOPE_001');
    expect((await call('POST', `/projects/${pid}/testcases/cleanup`, {})).status).toBe(409);
    const other = await start(await project(), { mode: 'chat', goal: 'hi' });
    expect((await call('POST', '/mcp/cases/cleanup', { projectId: other.projectId, sessionId: other.id, remove: REMOVE })).status).toBe(409);
  });
});
