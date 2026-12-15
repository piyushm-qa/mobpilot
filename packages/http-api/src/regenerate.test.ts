import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdbClient, DeviceEngine } from '@mobpilot/core-engine';
import type { ProcessRunner } from '@mobpilot/ai-orchestrator';
import type { RegenerationView, TestCase } from '@mobpilot/shared';
import { createServer, type MobPilotServer } from './server';

const TOKEN = 'test-token';
const H = { 'x-mobpilot-token': TOKEN };
let dir: string;
let srv: MobPilotServer;
let prompts: string[];

/**
 * A fake `claude` like the real one: it works until `finishTurn()`, then reports its result and
 * stays alive (waiting for a reply) until it is stopped.
 */
let finishTurn: () => void = () => {};
/** Set to make the next agent fail to start (e.g. the Claude CLI is missing). */
let failNextStart = false;
const fakeClaude: ProcessRunner = (_cmd, _args, stdin) => {
  if (failNextStart) { failNextStart = false; throw new Error('claude: command not found'); }
  prompts.push(stdin);
  let killedFlag = false;
  let release: () => void = () => {};
  const killed = new Promise<void>((r) => { release = r; });
  let done: () => void = () => {};
  const turn = new Promise<void>((r) => { done = r; });
  finishTurn = () => done();
  async function* lines(): AsyncGenerator<string> {
    yield JSON.stringify({ type: 'system', subtype: 'init', session_id: 'claude-1' });
    await Promise.race([turn, killed]);
    if (killedFlag) return;
    yield JSON.stringify({ type: 'result', is_error: false, result: 'ok' });
    await killed;
  }
  return { lines: lines(), send: () => {}, endInput: () => {}, kill: () => { killedFlag = true; release(); }, exited: new Promise(() => {}) };
};

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mp-regen-'));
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
  await srv.app.close();
  await rm(dir, { recursive: true, force: true });
});

const call = async <T = unknown>(method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown): Promise<{ status: number; body: T }> => {
  const r = await srv.app.inject({ method, url: `/api/v1${url}`, headers: H, ...(payload !== undefined ? { payload: payload as object } : {}) });
  return { status: r.statusCode, body: (r.body ? r.json() : null) as T };
};

const base = { type: 'Functional', priority: 'High', preconditions: 'Logged out' };

/** A project with LOGIN_001 (passed), LOGIN_002 and CART_001. */
async function setup(): Promise<{ pid: string; cases: () => Promise<TestCase[]>; byCode: (code: string) => Promise<TestCase | undefined> }> {
  const pid = (await call<{ id: string }>('POST', '/projects', { name: 'Shop', platform: 'android', appPackage: 'com.shop', module: 'LOGIN' })).body.id;
  await call('POST', `/projects/${pid}/testcases`, { cases: [
    { ...base, module: 'LOGIN', title: 'Login with password', steps: ['Enter password', 'Tap Sign in'], expected: 'Home is shown' },
    { ...base, module: 'LOGIN', title: 'Remember me', steps: ['Tick Remember me'], expected: 'Still logged in after restart' },
    { ...base, module: 'CART', title: 'Add to cart', steps: ['Tap Add'], expected: 'Cart shows 1' },
  ] });
  const cases = async (): Promise<TestCase[]> => (await call<TestCase[]>('GET', `/projects/${pid}/testcases`)).body;
  const byCode = async (code: string): Promise<TestCase | undefined> => (await cases()).find((c) => c.code === code);
  const login1 = (await byCode('TC_LOGIN_001'))!;
  await call('PUT', `/projects/${pid}/testcases/${login1.id}`, { status: 'passed', actual: 'Home shown' });
  return { pid, cases, byCode };
}

const view = async (pid: string): Promise<RegenerationView | null> => (await call<RegenerationView | null>('GET', `/projects/${pid}/testcases/regeneration`)).body;

describe('re-saving a test case with the same code', () => {
  it('keeps its result when nothing a tester follows changed, and resets it to pending when the steps change', async () => {
    const { pid, byCode } = await setup();
    // Priority only: the earlier pass still applies.
    await call('POST', `/projects/${pid}/testcases`, { cases: [{ ...base, code: 'TC_LOGIN_001', module: 'LOGIN', priority: 'Critical', title: 'Login with password', steps: ['Enter password', 'Tap Sign in'], expected: 'Home is shown' }] });
    expect(await byCode('TC_LOGIN_001')).toMatchObject({ status: 'passed', actual: 'Home shown', priority: 'Critical' });
    // New steps: the old pass was for a different case, so it must be run again.
    await call('POST', `/projects/${pid}/testcases`, { cases: [{ ...base, code: 'TC_LOGIN_001', module: 'LOGIN', title: 'Login with OTP', steps: ['Enter OTP'], expected: 'Home is shown' }] });
    const tc = await byCode('TC_LOGIN_001');
    expect(tc).toMatchObject({ status: 'pending', title: 'Login with OTP' });
    expect(tc?.actual).toBeUndefined();
  });
});

describe('regenerate test cases', () => {
  it('deletes the old cases in scope at once, the agent writes a new set from 001, and keep makes it final', async () => {
    const { pid, cases, byCode } = await setup();
    const cart = await byCode('TC_CART_001');

    const start = await call<RegenerationView>('POST', `/projects/${pid}/testcases/regenerate`, { module: 'LOGIN', instructions: 'Login now uses an OTP' });
    expect(start.status).toBe(200);
    expect(start.body.regeneration).toMatchObject({ module: 'LOGIN', state: 'running', total: 2 });
    expect(start.body.regeneration).not.toHaveProperty('snapshot');
    // The old LOGIN cases are gone before the agent writes anything; other modules are untouched.
    expect((await cases()).map((c) => c.code)).toEqual(['TC_CART_001']);
    expect(await byCode('TC_CART_001')).toEqual(cart);
    expect(start.body.diff.added).toEqual([]);
    expect(start.body.diff.deleted.map((c) => c.code)).toEqual(['TC_LOGIN_001', 'TC_LOGIN_002']);

    const prompt = JSON.parse(prompts[0]!).message.content as string;
    expect(prompt).toContain('REGENERATE TEST CASES');
    expect(prompt).toContain('Its 2 test cases were deleted: write a complete new set for module LOGIN only');
    expect(prompt).toContain('numbered from 001 again');
    expect(prompt).toContain('Login now uses an OTP');
    expect(prompt).not.toContain('suggest_test_case_removal');
    const sid = start.body.session.id;

    // Only one at a time.
    expect((await call('POST', `/projects/${pid}/testcases/regenerate`, {})).status).toBe(409);

    // The agent writes new cases without codes: numbering starts at 001 again.
    await call('POST', `/projects/${pid}/testcases`, { sessionId: sid, cases: [
      { ...base, module: 'LOGIN', title: 'Login with OTP', steps: ['Enter phone', 'Enter OTP 123456'], expected: 'Home is shown' },
      { ...base, module: 'LOGIN', title: 'Wrong OTP is rejected', steps: ['Enter OTP 000000'], expected: 'Error "Invalid code" is shown' },
    ] });
    expect(await byCode('TC_LOGIN_001')).toMatchObject({ title: 'Login with OTP', status: 'pending' });
    expect((await byCode('TC_LOGIN_001'))?.actual).toBeUndefined(); // the old pass is not carried over
    expect(await byCode('TC_LOGIN_002')).toMatchObject({ title: 'Wrong OTP is rejected', status: 'pending' });

    const running = (await view(pid))!;
    expect(running.regeneration.state).toBe('running');
    expect(running.session.live).toBe(true);
    expect(running.diff.added.map((c) => [c.code, c.title])).toEqual([['TC_LOGIN_001', 'Login with OTP'], ['TC_LOGIN_002', 'Wrong OTP is rejected']]);
    expect(running.diff.deleted.map((c) => c.title)).toEqual(['Login with password', 'Remember me']);

    // Nothing can be kept while the agent is still writing.
    const rid = running.regeneration.id;
    expect((await call('POST', `/projects/${pid}/testcases/regeneration/${rid}/keep`, {})).status).toBe(409);

    // The agent finishes its turn but its process stays alive for replies: that is still "finished".
    finishTurn();
    const review = await vi.waitFor(async () => {
      const v = (await view(pid))!;
      expect(v.regeneration.state).toBe('review');
      return v;
    }, { timeout: 5000, interval: 20 });
    expect(review.session).toMatchObject({ status: 'done', live: false });

    const kept = await call('POST', `/projects/${pid}/testcases/regeneration/${rid}/keep`, {});
    expect(kept.body).toEqual({ kept: true });
    expect((await cases()).map((c) => [c.code, c.title]).sort()).toEqual([
      ['TC_CART_001', 'Add to cart'], ['TC_LOGIN_001', 'Login with OTP'], ['TC_LOGIN_002', 'Wrong OTP is rejected'],
    ]);
    expect(await view(pid)).toBeNull();
    // Finished regenerations cannot be kept or restored again.
    expect((await call('POST', `/projects/${pid}/testcases/regeneration/${rid}/restore`)).status).toBe(409);
    // There is no endpoint left for suggesting removals.
    expect((await call('POST', `/projects/${pid}/testcases/regeneration/suggest-removal`, { sessionId: sid, cases: [{ code: 'TC_LOGIN_001', reason: 'x' }] })).status).toBe(404);
  });

  it('regenerating all modules deletes every case', async () => {
    const { pid, cases } = await setup();
    const start = await call<RegenerationView>('POST', `/projects/${pid}/testcases/regenerate`, {});
    expect(start.body.regeneration).toMatchObject({ state: 'running', total: 3 });
    expect(await cases()).toEqual([]);
    expect(JSON.parse(prompts[0]!).message.content).toContain('Regenerate all test cases. The 3 test cases were deleted');
  });

  it('restores the exact previous cases, stopping the agent first, and keeps hand-added cases under a free code', async () => {
    const { pid, cases, byCode } = await setup();
    const before = await cases();
    const start = await call<RegenerationView>('POST', `/projects/${pid}/testcases/regenerate`, { module: 'LOGIN' });
    const sid = start.body.session.id;
    await call('POST', `/projects/${pid}/testcases`, { sessionId: sid, cases: [
      { ...base, module: 'LOGIN', title: 'Agent-added case', steps: ['x'], expected: 'y' },
    ] });
    // The user adds a case by hand meanwhile (no session). Numbering restarted, so it took TC_LOGIN_002,
    // a code of a deleted case: a restore must neither delete it nor leave two cases with one code.
    await call('POST', `/projects/${pid}/testcases`, { cases: [{ ...base, module: 'LOGIN', title: 'Hand-added case', steps: ['a'], expected: 'b' }] });
    expect(await byCode('TC_LOGIN_002')).toMatchObject({ title: 'Hand-added case' });

    const restore = await call<{ restored: number; removedAdded: number }>('POST', `/projects/${pid}/testcases/regeneration/${start.body.regeneration.id}/restore`);
    expect(restore.body).toEqual({ restored: 2, removedAdded: 1 });

    for (const code of ['TC_LOGIN_001', 'TC_LOGIN_002', 'TC_CART_001']) expect(await byCode(code)).toEqual(before.find((c) => c.code === code));
    expect(await byCode('TC_LOGIN_001')).toMatchObject({ status: 'passed', actual: 'Home shown', title: 'Login with password' });
    const after = await cases();
    expect(after.map((c) => c.title)).not.toContain('Agent-added case');
    expect(after.find((c) => c.title === 'Hand-added case')?.code).toBe('TC_LOGIN_003');
    expect(new Set(after.map((c) => c.code)).size).toBe(after.length);
    const session = (await call<{ session: { status: string } }>('GET', `/projects/${pid}/sessions/${sid}`)).body.session;
    expect(session.status).toBe('stopped');
    expect(await view(pid)).toBeNull();
  });

  it('puts the old cases back when the agent cannot start', async () => {
    const { pid, cases } = await setup();
    const before = await cases();
    failNextStart = true;
    const r = await call('POST', `/projects/${pid}/testcases/regenerate`, { module: 'LOGIN' });
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(await cases()).toEqual(before);
    expect(await view(pid)).toBeNull();
  });

  it('refuses an empty scope and validates input, deleting nothing', async () => {
    const { pid, cases } = await setup();
    const empty = await call<{ error?: string; message?: string }>('POST', `/projects/${pid}/testcases/regenerate`, { module: 'PROFILE' });
    expect(empty.status).toBe(400);
    expect(JSON.stringify(empty.body)).toContain('no test cases in module PROFILE');
    expect((await call('POST', `/projects/${pid}/testcases/regenerate`, { instructions: 'x'.repeat(4001) })).status).toBe(400);
    expect(prompts).toHaveLength(0);
    expect(await cases()).toHaveLength(3);
  });
});

describe('agent context: test-case coverage', () => {
  it('gives counts per module and type, and lists cases only while the list is small', async () => {
    const { pid } = await setup();
    const ctx = (await call<{ testCaseCoverage: { module: string; total: number; byType: Record<string, number> }[]; testCases: unknown }>('GET', `/mcp/context?projectId=${pid}`)).body;
    expect(ctx.testCaseCoverage.map((m) => [m.module, m.total])).toEqual([['CART', 1], ['LOGIN', 2]]);
    expect(ctx.testCaseCoverage[1]).not.toHaveProperty('missing');
    expect(ctx.testCases).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'TC_LOGIN_001', module: 'LOGIN', type: 'Functional' })]));

    const many = Array.from({ length: 100 }, (_, i) => ({ ...base, module: 'BIG', type: 'Boundary', title: `Case ${i}`, steps: ['x'], expected: 'y' }));
    await call('POST', `/projects/${pid}/testcases`, { cases: many });
    await call('POST', `/projects/${pid}/testcases`, { cases: many });
    const big = (await call<{ testCaseCoverage: { module: string; byType: Record<string, number> }[]; testCases: unknown }>('GET', `/mcp/context?projectId=${pid}`)).body;
    expect(big.testCases).toBe('203 cases: read them with get_test_cases (by module or codes); counts are in testCaseCoverage.');
    expect(big.testCaseCoverage.find((m) => m.module === 'BIG')!.byType).toEqual({ Boundary: 200 });
  }, 30_000); // writes 200 case files: slow on Windows while the whole suite runs in parallel

  it('accepts the new categories such as Security, Boundary and Content', async () => {
    const { pid, byCode } = await setup();
    const r = await call('POST', `/projects/${pid}/testcases`, { cases: [{ ...base, module: 'LOGIN', type: 'Content', title: 'Sign in button label is spelled correctly', steps: ['Open login'], expected: 'Button reads "Sign in"' }] });
    expect(r.status).toBe(200);
    expect(await byCode('TC_LOGIN_003')).toMatchObject({ type: 'Content' });
    expect((await call('POST', `/projects/${pid}/testcases`, { cases: [{ ...base, type: 'Spelling', title: 'x', steps: ['x'], expected: 'y' }] })).status).toBe(400);
  });
});

describe('generate test cases from the scope documents', () => {
  const upload = (pid: string, name: string, kind: string) => call('POST', `/projects/${pid}/docs`,
    { name, kind, mime: 'text/markdown', base64: Buffer.from('# Scope\nLogin, Cart, Payment').toString('base64') });

  it('needs a scope document: credentials alone are not enough', async () => {
    const { pid } = await setup();
    const none = await call('POST', `/projects/${pid}/testcases/generate`, {});
    expect(none.status).toBe(400);
    expect(JSON.stringify(none.body)).toContain('Upload the scope of work');
    await upload(pid, 'accounts.md', 'credentials');
    expect((await call('POST', `/projects/${pid}/testcases/generate`, {})).status).toBe(400);
    expect(prompts).toHaveLength(0);
  });

  it('starts one generation session, reports progress, and blocks overlapping test-case agents', async () => {
    const { pid } = await setup();
    await upload(pid, 'SOW.md', 'sow');
    const g = await call<{ session: { id: string } }>('POST', `/projects/${pid}/testcases/generate`, { instructions: 'Start with Login' });
    expect(g.status).toBe(200);
    const prompt = JSON.parse(prompts[0]!).message.content as string;
    expect(prompt).toContain('GENERATE TEST CASES FROM THE DOCUMENTS');
    expect(prompt).toContain('Generate test cases from: SOW.md.');
    expect(prompt).toContain('3 test cases already exist');
    expect(prompt).toContain('Start with Login');
    const sid = g.body.session.id;
    const session = (await call<{ session: { mode: string; title: string } }>('GET', `/projects/${pid}/sessions/${sid}`)).body.session;
    expect(session).toMatchObject({ mode: 'testcases', title: 'Generate test cases' });

    expect((await call('POST', `/projects/${pid}/testcases/generate`, {})).status).toBe(409);
    expect((await call('POST', `/projects/${pid}/testcases/regenerate`, {})).status).toBe(409);

    await call('POST', `/projects/${pid}/testcases`, { sessionId: sid, cases: [
      { ...base, module: 'PAYMENT', type: 'Security', title: 'Card number is masked', steps: ['Open payment'], expected: 'Only last 4 digits shown' },
      { ...base, module: 'PAYMENT', type: 'Boundary', title: 'Amount 0 is rejected', steps: ['Enter 0'], expected: 'Error "Enter an amount"' },
    ] });
    expect((await call('GET', `/projects/${pid}/testcases/generation`)).body).toEqual({ session: { id: sid, status: 'running', live: true }, saved: 2 });

    // The agent stops to ask something: the page sees "waiting" and can fetch just the open question.
    const asked = await call<{ questionId: string }>('POST', '/mcp/ask', {
      projectId: pid, sessionId: sid, kind: 'question', header: 'Mobile phase',
      question: 'Do the mobile apps ship in Phase 1?', options: [{ label: 'Phase 1' }, { label: 'Phase 3' }],
    });
    // The status is set just after the question is stored.
    await vi.waitFor(async () => expect((await call<{ session: { status: string } }>('GET', `/projects/${pid}/testcases/generation`)).body.session.status).toBe('waiting'), { timeout: 5000, interval: 20 });
    const open = await call<{ id: string; header: string; question: string; options: { label: string }[] }[]>('GET', `/projects/${pid}/sessions/${sid}/questions`);
    expect(open.body).toEqual([expect.objectContaining({ id: asked.body.questionId, header: 'Mobile phase', question: 'Do the mobile apps ship in Phase 1?' })]);
    expect(open.body[0]!.options.map((o) => o.label)).toEqual(['Phase 1', 'Phase 3']);
    expect((await call('GET', `/projects/${pid}/sessions/ses_nope/questions`)).status).toBe(404);
    await call('POST', `/questions/${asked.body.questionId}/answer`, { selected: ['Phase 1'] });
    expect((await call('GET', `/projects/${pid}/sessions/${sid}/questions`)).body).toEqual([]);

    // Finished its turn (process still alive for replies): no longer "generating", and a new run may start.
    finishTurn();
    await vi.waitFor(async () => expect((await call('GET', `/projects/${pid}/testcases/generation`)).body).toBeNull(), { timeout: 5000, interval: 20 });
    // The cases it saved stay.
    expect((await call<TestCase[]>('GET', `/projects/${pid}/testcases`)).body).toHaveLength(5);
  });
});
