import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdbClient, DeviceEngine } from '@mobpilot/core-engine';
import type { ProcessRunner } from '@mobpilot/ai-orchestrator';
import { passBugCounts, type Bug, type PassView } from '@mobpilot/shared';
import { encodePng } from './annotate';
import { createServer, type MobPilotServer } from './server';

const TOKEN = 'test-token';
const H = { 'x-mobpilot-token': TOKEN };
let dir: string;
let srv: MobPilotServer;

/** A fake `claude` that keeps working until it is stopped. */
const fakeClaude: ProcessRunner = () => {
  let release: () => void = () => {};
  const killed = new Promise<void>((r) => { release = r; });
  async function* lines(): AsyncGenerator<string> {
    yield JSON.stringify({ type: 'system', subtype: 'init', session_id: 'claude-1' });
    await killed;
  }
  return { lines: lines(), send: () => {}, endInput: () => {}, kill: () => release(), exited: new Promise(() => {}) };
};

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mp-common-'));
  srv = await createServer({
    workspaceRoot: dir, token: TOKEN, apiBaseUrl: 'http://127.0.0.1:0',
    engine: new DeviceEngine(new AdbClient(async () => Buffer.from('List of devices attached\n'))), watchIntervalMs: 60_000,
    runtime: { runtimeDir: join(dir, 'rt'), nodeBin: process.execPath },
    agent: { mcpServerPath: '/x.mjs', mcpRuntimeCommand: process.execPath, defaultClaudeBin: 'claude' },
    agentRunner: fakeClaude,
  });
  vi.spyOn(srv.ctx.engine, 'screenshot').mockResolvedValue(encodePng({ width: 100, height: 200, data: Buffer.alloc(100 * 200 * 4, 255) }));
});
afterEach(async () => {
  srv.ctx.agents.stopAll();
  await srv.app.close();
  await rm(dir, { recursive: true, force: true });
});

const call = async <T = unknown>(method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown): Promise<{ status: number; body: T }> => {
  const r = await srv.app.inject({ method, url: `/api/v1${url}`, headers: H, ...(payload !== undefined ? { payload: payload as object } : {}) });
  return { status: r.statusCode, body: (r.body ? r.json() : null) as T };
};
const project = async (): Promise<string> => (await call<{ id: string }>('POST', '/projects', { name: 'Shop', platform: 'android', appPackage: 'com.shop', module: 'LOGIN', startUrl: 'https://shop.test' })).body.id;
const bugs = async (pid: string): Promise<Bug[]> => (await call<Bug[]>('GET', `/projects/${pid}/bugs`)).body;
const getBug = async (pid: string, id: string): Promise<Bug> => (await bugs(pid)).find((b) => b.id === id)!;
const save = async (pid: string, b: Partial<Bug> & { title: string }): Promise<Bug> =>
  (await call<Bug>('POST', `/projects/${pid}/bugs`, { steps: ['Open it'], expected: 'Right', actual: 'Wrong', severity: 'Medium', ...b })).body;
/** The agent reports a bug in the app. */
const report = (pid: string, b: Record<string, unknown>) =>
  call<{ questionId?: string; text?: string; error?: string }>('POST', '/mcp/bug', { projectId: pid, sessionId: 'ses_a', deviceId: 'EMU1', category: 'UI', severity: 'Low', steps: ['Open it'], expected: 'Full text', actual: 'Cut off', ...b });
const answer = async (qid: string): Promise<string> => (await call<{ text: string }>('GET', `/mcp/ask/${qid}`)).body.text;

describe('the agent finds the same problem again', () => {
  it('saves nothing until the agent says whether it is the same problem', async () => {
    const pid = await project();
    expect((await report(pid, { module: 'Add Produce', title: 'Placeholder text is cropped' })).body.questionId).toBeTruthy();
    const [first] = await bugs(pid);
    const again = await report(pid, { module: 'Edit Profile', title: 'Placeholder of the Country field is cut off' });
    expect(again.status).toBe(200);
    expect(again.body.questionId).toBeUndefined();
    expect(again.body.text).toMatch(/NOT SAVED YET/);
    expect(again.body.text).toContain(first!.id);
    expect(again.body.text).toContain('Found in: Add Produce');
    expect(await bugs(pid)).toHaveLength(1);

    // A different problem on the same screen is saved at once.
    expect((await report(pid, { module: 'Add Produce', title: 'Save button does not respond' })).body.questionId).toBeTruthy();
    // And so is a look-alike with a reason.
    expect((await report(pid, { module: 'Reports', title: 'Placeholder text is cropped', differs: 'Only with the 1.3 text size' })).body.questionId).toBeTruthy();
    expect((await bugs(pid)).map((b) => b.title)).toHaveLength(3);
  });

  it('makes it a common bug with a place per screen, and lists a screen once', async () => {
    const pid = await project();
    await report(pid, { module: 'Add Produce', title: 'Placeholder text is cropped', testCaseCode: 'TC_PROD_001' });
    const [first] = await bugs(pid);
    const r = await report(pid, { module: 'Edit Profile', title: 'Placeholder of the Country field is cut off', sameAs: first!.id, severity: 'High', note: 'The Country field', testCaseCode: 'TC_PROF_002' });
    expect(await answer(r.body.questionId!)).toContain(`Added to common bug ${first!.id}, which now has 2 places.`);

    const [common, ...others] = await bugs(pid);
    expect(others).toEqual([]);
    expect(common).toMatchObject({ id: first!.id, title: 'Common bug – Mobile – Dev – Placeholder text is cropped', severity: 'High', status: 'open' });
    expect(common!.places!.map((x) => [x.module, x.note, x.testCaseCode])).toEqual([['Add Produce', undefined, 'TC_PROD_001'], ['Edit Profile', 'The Country field', 'TC_PROF_002']]);
    // Each place has its own screenshot.
    expect(common!.places![1]!.attachments).toHaveLength(1);
    expect(common!.places![1]!.attachments[0]).not.toBe(common!.places![0]!.attachments[0]);

    const known = await report(pid, { module: 'edit profile', title: 'Placeholder is cropped', sameAs: first!.id });
    expect(known.body.text).toMatch(/already lists this screen \(Edit Profile\)/);
    const third = await report(pid, { module: 'Orders', title: 'Placeholder is cropped', sameAs: first!.id, commonTitle: 'Long text is cut off with no way to read it' });
    expect(await answer(third.body.questionId!)).toContain('now has 3 places');
    expect((await getBug(pid, first!.id)).title).toBe('Common bug – Mobile – Dev – Long text is cut off with no way to read it');

    // What the agent reads at the start, and what a spreadsheet shows per test case.
    const context = (await call<{ openBugs: { places?: string[]; testCaseCode?: string }[] }>('GET', `/mcp/context?projectId=${pid}`)).body;
    expect(context.openBugs[0]).toMatchObject({ places: ['Add Produce', 'Edit Profile', 'Orders'], testCaseCode: 'TC_PROD_001, TC_PROF_002' });
  });

  it('opens a closed bug again, keeps the app and the web apart and refuses an unknown bug', async () => {
    const pid = await project();
    const closed = await save(pid, { title: '[Cart] Total is wrong', surface: 'app', status: 'closed' });
    const ticket = await save(pid, { title: '[Leads] Too much white space below the table', surface: 'web', status: 'closed' });
    expect((await report(pid, { module: 'Orders', title: 'Total is wrong' })).body.text).toContain('(closed: adding a place reopens it)');
    await report(pid, { module: 'Orders', title: 'Total is wrong', sameAs: closed.id });
    expect(await getBug(pid, closed.id)).toMatchObject({ status: 'open', title: 'Common bug – Mobile – Dev – Total is wrong' });
    const wrongSide = await report(pid, { module: 'Orders', title: 'Too much white space below the table', sameAs: ticket.id });
    expect(wrongSide.status).toBe(422);
    expect(wrongSide.body.error).toMatch(/different code/);
    expect((await report(pid, { module: 'Orders', title: 'Total is wrong', sameAs: 'bug_nope' })).status).toBe(422);
    // The same problem on the same screen, after it was fixed: open again, with no second place.
    await call('PUT', `/projects/${pid}/bugs/${closed.id}`, { status: 'closed' });
    expect((await report(pid, { module: 'Cart', title: 'Total is wrong', sameAs: closed.id })).body.text).toMatch(/closed and is open again/);
    const b = await getBug(pid, closed.id);
    expect(b.status).toBe('open');
    expect(b.places).toHaveLength(2);
  });

  it('lets two agents report the same problem at the same moment without saving it twice', async () => {
    const pid = await project();
    const both = await Promise.all([
      report(pid, { module: 'Add Produce', title: 'Placeholder text is cropped' }),
      report(pid, { module: 'Orders', title: 'Placeholder text is cropped', sessionId: 'ses_b' }),
    ]);
    expect(both.filter((r) => r.body.questionId)).toHaveLength(1);
    expect(both.find((r) => !r.body.questionId)!.body.text).toMatch(/NOT SAVED YET/);
    expect(await bugs(pid)).toHaveLength(1);
  });
});

describe('merging and splitting bugs', () => {
  it('merges bugs into one, and splitting brings back exactly what there was', async () => {
    const pid = await project();
    const a = await save(pid, { title: 'Add Produce – Mobile – Dev – Placeholder is cropped', module: 'Add Produce', surface: 'app', testCaseCode: 'TC_PROD_001', attachments: ['art_a'] });
    const b = await save(pid, { title: 'Orders – Mobile – Dev – Placeholder is cut off', module: 'Orders', surface: 'app', severity: 'High', testCaseCode: 'TC_ORD_001', attachments: ['art_b'] });
    const c = await save(pid, { title: '[Profile] Hint text truncated', surface: 'app', severity: 'Low', status: 'closed' });
    const before = new Map((await bugs(pid)).map((x) => [x.id, x]));

    const merged = (await call<Bug>('POST', `/projects/${pid}/bugs/merge`, { bugIds: [b.id, a.id, c.id] })).body;
    expect(merged).toMatchObject({ id: a.id, title: 'Common bug – Mobile – Dev – Placeholder is cropped', severity: 'High', status: 'open' });
    expect(merged.places!.map((x) => x.module)).toEqual(['Add Produce', 'Orders', 'Profile']);
    expect(await bugs(pid)).toHaveLength(1);
    // The agent may still name a bug by the id it had.
    expect((await report(pid, { module: 'orders', title: 'Placeholder is cropped', sameAs: b.id })).body.text).toMatch(new RegExp(`${a.id} already lists this screen`));

    const one = (await call<{ bug: Bug; restored: Bug[] }>('POST', `/projects/${pid}/bugs/${a.id}/split`, { placeId: merged.places![1]!.id })).body;
    expect(one.restored.map((x) => x.id)).toEqual([b.id]);
    expect(one.bug.places!.map((x) => x.module)).toEqual(['Add Produce', 'Profile']);
    await call('POST', `/projects/${pid}/bugs/${a.id}/split`, {});
    const strip = ({ updatedAt: _u, ...x }: Bug) => ({ ...x, ...(x.retests?.length ? {} : { retests: undefined }) });
    const after = await bugs(pid);
    expect(after).toHaveLength(3);
    for (const x of after) expect(strip(x)).toEqual(strip(before.get(x.id)!));
  });

  it('keeps the bug that has a ticket, and refuses to mix the app with the web', async () => {
    const pid = await project();
    const a = await save(pid, { title: '[Cart] Total is wrong', surface: 'app' });
    const b = await save(pid, { title: '[Orders] Total is wrong', surface: 'app' });
    const web = await save(pid, { title: '[Leads] Total is wrong', surface: 'web' });
    await srv.ctx.store.bugs.update(pid, b.id, (x) => ({ ...x, status: 'filed', external: { system: 'jira', id: 'QA-12', url: 'https://x/QA-12' } }));
    expect((await call<{ error: string }>('POST', `/projects/${pid}/bugs/merge`, { bugIds: [a.id, web.id] })).body.error).toMatch(/merge the two sides separately/);
    expect((await call('POST', `/projects/${pid}/bugs/merge`, { bugIds: [a.id, a.id] })).status).toBe(400);
    const merged = (await call<Bug>('POST', `/projects/${pid}/bugs/merge`, { bugIds: [a.id, b.id], title: 'Totals ignore the discount' })).body;
    expect(merged).toMatchObject({ id: b.id, status: 'filed', external: { id: 'QA-12' }, title: 'Common bug – Mobile – Dev – Totals ignore the discount' });
    expect(merged.places![0]!.module).toBe('Orders');
  });

  it('turns a place the agent added into a bug of its own', async () => {
    const pid = await project();
    await report(pid, { module: 'Add Produce', title: 'Placeholder text is cropped' });
    const [first] = await bugs(pid);
    await report(pid, { module: 'Orders', title: 'Placeholder is cropped', sameAs: first!.id, testCaseCode: 'TC_ORD_001' });
    const common = await getBug(pid, first!.id);
    const r = (await call<{ bug: Bug; restored: Bug[] }>('POST', `/projects/${pid}/bugs/${first!.id}/split`, {})).body;
    expect(r.bug).toMatchObject({ id: first!.id, title: 'Add Produce – Mobile – Dev – Placeholder text is cropped' });
    expect(r.bug.places).toBeUndefined();
    expect(r.restored[0]).toMatchObject({ title: 'Orders – Mobile – Dev – Placeholder text is cropped', module: 'Orders', testCaseCode: 'TC_ORD_001', attachments: common.places![1]!.attachments });
    expect((await call('POST', `/projects/${pid}/bugs/${first!.id}/split`, {})).status).toBe(400);
  });
});

describe('retesting a common bug', () => {
  const retest = (pid: string, sessionId: string, b: Record<string, unknown>) => call<{ result: string; status: string; text: string; error?: string }>('POST', '/mcp/retest', { projectId: pid, sessionId, deviceId: 'EMU1', note: 'Checked', ...b });

  async function common() {
    const pid = await project();
    const a = await save(pid, { title: '[Add Produce] Placeholder is cropped', surface: 'app', reproducibility: 'Always' });
    const b = await save(pid, { title: '[Orders] Placeholder is cropped', surface: 'app' });
    const bug = (await call<Bug>('POST', `/projects/${pid}/bugs/merge`, { bugIds: [a.id, b.id] })).body;
    const pass = (await call<PassView>('POST', `/projects/${pid}/bugs/retest`, { deviceId: 'EMU1', bugIds: [bug.id] })).body.pass;
    return { pid, bug, other: b, pass, first: bug.places![0]!.id, second: bug.places![1]!.id };
  }

  it('closes it only when every place is fixed', async () => {
    const { pid, bug, pass, first, second } = await common();
    const listed = (await call<{ bugs: { places: { placeId: string; where: string; minimumAttempts: number; retest: string }[] }[] }>('GET', `/mcp/bugs?projectId=${pid}&sessionId=${pass.sessionId}`)).body;
    expect(listed.bugs[0]!.places).toMatchObject([{ placeId: first, where: 'Add Produce', minimumAttempts: 2, retest: 'to do' }, { placeId: second, where: 'Orders', minimumAttempts: 1, retest: 'to do' }]);

    const none = await retest(pid, pass.sessionId, { bugId: bug.id, result: 'fixed', attempts: 2 });
    expect(none.status).toBe(422);
    expect(none.body.error).toContain(`${first} (Add Produce)`);
    expect((await retest(pid, pass.sessionId, { bugId: bug.id, placeId: first, result: 'fixed', attempts: 1 })).status).toBe(422);

    const one = await retest(pid, pass.sessionId, { bugId: bug.id, placeId: first, result: 'fixed', attempts: 2 });
    expect(one.body).toMatchObject({ status: 'open' });
    expect(one.body.text).toContain(`1 of 2 places left: ${second} (Orders)`);
    expect(passBugCounts(pass, await bugs(pid))).toMatchObject({ fixed: 0, notRetested: 1 });

    const two = await retest(pid, pass.sessionId, { bugId: bug.id, placeId: second, result: 'fixed', attempts: 1 });
    expect(two.body).toMatchObject({ status: 'closed' });
    expect(two.body.text).toMatch(/Every place is fixed, so the bug is closed/);
    expect(passBugCounts(pass, await bugs(pid))).toMatchObject({ fixed: 1, notRetested: 0 });
  });

  it('is still failing as soon as one place is, and cannot be split or merged while the retest runs', async () => {
    const { pid, bug, pass, first, second } = await common();
    await retest(pid, pass.sessionId, { bugId: bug.id, placeId: second, result: 'still-failing', attempts: 1 });
    expect(passBugCounts(pass, await bugs(pid))).toMatchObject({ stillFailing: 1, notRetested: 0 });
    await retest(pid, pass.sessionId, { bugId: bug.id, placeId: first, result: 'fixed', attempts: 2 });
    expect((await getBug(pid, bug.id)).status).toBe('open');
    expect((await call('POST', `/projects/${pid}/bugs/${bug.id}/split`, {})).status).toBe(409);
  });

  it('keeps a pass made before the merge as it was, and splits the retests back to their bugs', async () => {
    const pid = await project();
    const a = await save(pid, { title: '[Add Produce] Placeholder is cropped', surface: 'app' });
    const b = await save(pid, { title: '[Orders] Placeholder is cropped', surface: 'app' });
    const pass = (await call<PassView>('POST', `/projects/${pid}/bugs/retest`, { deviceId: 'EMU1', bugIds: [a.id, b.id] })).body.pass;
    await retest(pid, pass.sessionId, { bugId: a.id, result: 'fixed', attempts: 2 });
    await retest(pid, pass.sessionId, { bugId: b.id, result: 'still-failing', attempts: 1 });
    await call('POST', `/projects/${pid}/sessions/${pass.sessionId}/stop`);
    const counts = passBugCounts(pass, await bugs(pid));
    expect(counts).toMatchObject({ total: 2, fixed: 1, stillFailing: 1 });

    await call('POST', `/projects/${pid}/bugs/merge`, { bugIds: [a.id, b.id] });
    expect(await getBug(pid, a.id)).toMatchObject({ status: 'open' }); // one of the two is still open
    expect(passBugCounts(pass, await bugs(pid))).toEqual(counts);

    await call('POST', `/projects/${pid}/bugs/${a.id}/split`, {});
    expect(await getBug(pid, a.id)).toMatchObject({ status: 'open', retests: [{ result: 'fixed' }] });
    expect(await getBug(pid, b.id)).toMatchObject({ status: 'open', retests: [{ result: 'still-failing' }] });
    expect(passBugCounts(pass, await bugs(pid))).toEqual(counts);
  });
});
