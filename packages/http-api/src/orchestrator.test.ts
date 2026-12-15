import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdbClient, DeviceEngine } from '@mobpilot/core-engine';
import type { AgentDetails, AgentNode, MobPilotEvent, OrchestratorTree, Session, StoredEvent, TeamNode } from '@mobpilot/shared';
import { createServer, type MobPilotServer } from './server';
import { surfaceLocks, teamStatus } from './services/orchestrator';
import { fakeClaude, type FakeProc } from './testing/fake-claude';

const TOKEN = 'test-token';
const H = { 'x-mobpilot-token': TOKEN };

let dir: string;
let srv: MobPilotServer;
let procs: FakeProc[];
let events: MobPilotEvent[];
let clock: number;
let fake = fakeClaude();

async function boot(): Promise<void> {
  srv = await createServer({
    workspaceRoot: dir, token: TOKEN, apiBaseUrl: 'http://127.0.0.1:0',
    engine: new DeviceEngine(new AdbClient(async () => Buffer.from('List of devices attached\n'))), watchIntervalMs: 60_000,
    runtime: { runtimeDir: join(dir, 'rt'), nodeBin: process.execPath },
    agent: { mcpServerPath: '/x.mjs', mcpRuntimeCommand: process.execPath, defaultClaudeBin: 'claude' },
    agentRunner: fake.runner,
    clock: () => clock,
  });
  srv.ctx.bus.subscribe((e) => events.push(e));
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mp-orch-'));
  fake = fakeClaude();
  procs = fake.procs;
  events = [];
  clock = Date.now();
  await boot();
});

afterEach(async () => {
  srv.ctx.agents.stopAll();
  await srv.app.close();
  // The stopped agents wind down (their last status) before their folder goes.
  await srv.ctx.agents.settled();
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

const call = async <T = unknown>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown): Promise<{ status: number; body: T }> => {
  const r = await srv.app.inject({ method, url: `/api/v1${url}`, headers: H, ...(payload !== undefined ? { payload: payload as object } : {}) });
  return { status: r.statusCode, body: (r.body ? r.json() : null) as T };
};

/** A web project with a user portal and an admin panel. */
async function webProject(name = 'Leaders'): Promise<string> {
  const r = await call<{ id: string }>('POST', '/projects', {
    name, platform: 'web', module: 'LOGIN',
    webUrls: [{ kind: 'web', url: 'https://app.leaders.test/signin' }, { kind: 'admin', url: 'https://admin.leaders.test/signin' }],
  });
  expect(r.status).toBe(200);
  return r.body.id;
}

const start = (pid: string, goal = 'Test the login') => call<Session & { error?: string; sessionId?: string }>('POST', `/projects/${pid}/sessions`, { mode: 'explore', goal });
const session = async (pid: string, sid: string) => (await call<{ session: Session; events: StoredEvent[] }>('GET', `/projects/${pid}/sessions/${sid}`)).body;
const tree = async (view = 'recent') => (await call<OrchestratorTree>('GET', `/orchestrator?view=${view}`)).body;
const agentsIn = (t: OrchestratorTree): AgentNode[] => t.projects.flatMap((p) => p.nodes.flatMap((n) => (n.kind === 'team' ? n.children : [n])));
const nodeOf = async (sid: string, view = 'recent') => agentsIn(await tree(view)).find((n) => n.id === sid);

const toolUse = (id: string, name: string, input: object = {}) => ({ type: 'assistant', message: { id: `m-${id}`, content: [{ type: 'tool_use', id, name, input }] } });
const toolResult = (id: string, text: string, isError = false) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: isError, content: text }] } });
const turnEnd = (totalCostUsd: number) => ({ type: 'result', result: 'Done', total_cost_usd: totalCostUsd, usage: { input_tokens: 100, output_tokens: 20 } });

describe('limits', () => {
  it('should refuse an agent over the per-project limit and say where to raise it', async () => {
    await call('PUT', '/settings', { orchestrator: { maxPerProject: 1 } });
    const pid = await webProject();
    expect((await start(pid)).status).toBe(200);

    const second = await start(pid, 'Test the admin panel');

    expect(second.status).toBe(409);
    expect(second.body.error).toMatch(/1 agents are working in this project.*Settings → Orchestrator/);
    // A refused session leaves nothing behind.
    expect((await call<Session[]>('GET', `/projects/${pid}/sessions`)).body).toHaveLength(1);
  });

  it('should refuse an agent over the overall limit, across projects', async () => {
    await call('PUT', '/settings', { orchestrator: { maxAgents: 1 } });
    expect((await start(await webProject('A'))).status).toBe(200);

    const other = await start(await webProject('B'));

    expect(other.status).toBe(409);
    expect(other.body.error).toMatch(/the most MobPilot runs at once/);
  });

  it('should keep the other limit fields when one is saved', async () => {
    await call('PUT', '/settings', { orchestrator: { maxAgents: 3, stalledMinutes: 20 } });
    await call('PUT', '/settings', { orchestrator: { maxPerProject: 2 } });

    expect((await tree()).limits).toEqual({ maxAgents: 3, maxPerProject: 2, parallelByDefault: true, stalledMinutes: 20 });
    expect((await call('PUT', '/settings', { orchestrator: { maxAgents: 99 } })).status).toBe(400);
  });
});

describe('phone and portal locks', () => {
  it('should refuse a second agent on the same portals and name the one in the way', async () => {
    const pid = await webProject();
    const first = (await start(pid)).body;

    const second = await start(pid, 'Another run');

    expect(second.status).toBe(409);
    expect(second.body.error).toMatch(/"Test the login" is working on Web app/);
    expect(second.body.sessionId).toBe(first.id);
  });

  it('should free the portals when the agent stops, so the next agent can start', async () => {
    const pid = await webProject();
    const first = (await start(pid)).body;

    await call('POST', `/projects/${pid}/sessions/${first.id}/stop`);

    expect((await start(pid, 'Next run')).status).toBe(200);
  });

  it('should free the portals between turns and take them back for the next message', async () => {
    const pid = await webProject();
    const first = (await start(pid)).body;
    procs[0]!.push(turnEnd(0.01));
    await vi.waitFor(async () => expect((await session(pid, first.id)).session.status).toBe('done'));

    // Between turns the portals are free: another agent may take them…
    const second = (await start(pid, 'Next run')).body;
    // …and the first one can't carry on while it works.
    const reply = await call<{ error: string }>('POST', `/projects/${pid}/sessions/${first.id}/messages`, { text: 'Carry on' });

    expect(reply.status).toBe(409);
    expect(reply.body.error).toMatch(/"Next run" is working on Web app/);
    // The refused message is not shown as sent.
    expect((await session(pid, first.id)).events.filter((e) => e.kind === 'user')).toHaveLength(1);
    await call('POST', `/projects/${pid}/sessions/${second.id}/stop`);
    expect((await call('POST', `/projects/${pid}/sessions/${first.id}/messages`, { text: 'Carry on' })).status).toBe(200);
  });

  it('should lock a team member to its own portal only', () => {
    const p = { platform: 'web' as const, webUrls: [{ kind: 'web' as const, url: 'https://a.test' }, { kind: 'admin' as const, url: 'https://admin.a.test' }] };
    expect(surfaceLocks({ projectId: 'p1', mode: 'explore' }, p)).toEqual(['web:p1:web-app', 'web:p1:admin-panel']);
    expect(surfaceLocks({ projectId: 'p1', mode: 'explore', role: 'member', surface: { kind: 'web', tab: 'admin-panel' } }, p)).toEqual(['web:p1:admin-panel']);
    expect(surfaceLocks({ projectId: 'p1', mode: 'explore', role: 'member', surface: { kind: 'app' }, deviceId: 'emulator-5554' }, p)).toEqual(['device:emulator-5554']);
    // The lead and test-case writing drive nothing.
    expect(surfaceLocks({ projectId: 'p1', mode: 'kickoff', role: 'lead' }, p)).toEqual([]);
    expect(surfaceLocks({ projectId: 'p1', mode: 'testcases' }, p)).toEqual([]);
  });
});

describe('queued team members', () => {
  it('should queue a member over the limit and start it with its brief when a slot frees', async () => {
    await call('PUT', '/settings', { orchestrator: { maxPerProject: 1 } });
    const pid = await webProject();
    const first = (await start(pid)).body;

    const member = await srv.ctx.agents.start({
      projectId: pid, mode: 'explore', goal: 'Admin side', role: 'member', parentId: 'team_1',
      surface: { kind: 'web', tab: 'admin-panel' }, prompt: 'MEMBER BRIEF',
    });

    expect(member.status).toBe('queued');
    expect(procs).toHaveLength(1);
    expect((await nodeOf(member.id, 'working'))?.status).toBe('queued');

    await call('POST', `/projects/${pid}/sessions/${first.id}/stop`);

    await vi.waitFor(() => expect(procs).toHaveLength(2));
    expect(procs[1]!.prompt).toBe('MEMBER BRIEF');
    expect(procs[1]!.mcpEnv).toMatchObject({ MOBPILOT_ROLE: 'member', MOBPILOT_TEAM_ID: 'team_1', MOBPILOT_WEB_TAB: 'admin-panel', MOBPILOT_SURFACE: 'admin-panel' });
    await vi.waitFor(async () => expect((await session(pid, member.id)).session.status).toBe('running'));
  });
});

describe('problems', () => {
  it('should flag three failed tool calls in a row and clear it after one works', async () => {
    const pid = await webProject();
    const s = (await start(pid)).body;
    for (const id of ['t1', 't2', 't3']) {
      procs[0]!.push(toolUse(id, 'mcp__mobpilot__web_act', { tab: 'web-app' }));
      procs[0]!.push(toolResult(id, `Unknown ref: e${id}\nmore detail`, true));
    }

    await vi.waitFor(async () => expect((await nodeOf(s.id, 'attention'))?.issues.map((i) => i.kind)).toEqual(['tool-errors']));
    const node = (await nodeOf(s.id))!;
    expect(node.issues[0]!.message).toMatch(/3 tool calls failed in a row\. The last one: web_act: Unknown ref: et3$/);
    expect(node.stats).toMatchObject({ toolCalls: 3, toolErrors: 3, errorStreak: 3, step: 'web_act · web-app' });
    expect(events.some((e) => e.type === 'agent.issue' && e['kind'] === 'tool-errors')).toBe(true);

    procs[0]!.push(toolUse('t4', 'mcp__mobpilot__web_snapshot'));
    procs[0]!.push(toolResult('t4', 'ok'));

    await vi.waitFor(async () => expect((await nodeOf(s.id))?.issues).toEqual([]));
  });

  it('should flag an agent with no activity past the limit, but not one waiting on the user', async () => {
    await call('PUT', '/settings', { orchestrator: { stalledMinutes: 10 } });
    const pid = await webProject();
    const quiet = (await start(pid)).body;
    procs[0]!.push(toolUse('t1', 'mcp__mobpilot__web_snapshot'));
    procs[0]!.push(toolResult('t1', 'ok'));
    await vi.waitFor(async () => expect((await nodeOf(quiet.id))?.stats?.toolCalls).toBe(1));

    clock += 11 * 60_000;
    await srv.ctx.orchestrator.check();
    const stalled = (await nodeOf(quiet.id))!.issues.find((i) => i.kind === 'stalled');
    expect(stalled?.message).toMatch(/^No activity for 1[01] min\. The last step: web_snapshot\.$/);

    // Asking the user is a wait, not a stall.
    procs[0]!.push(toolUse('t2', 'mcp__mobpilot__ask_user'));
    await vi.waitFor(async () => expect((await nodeOf(quiet.id))?.issues.find((i) => i.kind === 'stalled')).toBeUndefined());
    clock += 30 * 60_000;
    await srv.ctx.orchestrator.check();
    expect((await nodeOf(quiet.id))!.issues.find((i) => i.kind === 'stalled')).toBeUndefined();
  });

  it('should show what the agent waits on while it needs the user', async () => {
    const pid = await webProject();
    const s = (await start(pid)).body;

    await call('POST', '/mcp/ask', { projectId: pid, sessionId: s.id, kind: 'approval', question: 'Approve the module map?', header: 'Plan' });

    await vi.waitFor(async () => expect((await nodeOf(s.id, 'attention'))?.status).toBe('waiting'));
    expect((await nodeOf(s.id))!.issues).toEqual([expect.objectContaining({ kind: 'waiting', message: 'Needs you to approve a plan: Plan' })]);
    expect((await call<AgentDetails>('GET', `/orchestrator/sessions/${pid}/${s.id}`)).body.question).toBe('Plan');
    expect((await tree()).counts).toMatchObject({ working: 1, waiting: 1, problems: 0 });
  });

  it("should flag MobPilot's tools failing to connect, and list the failed steps for review", async () => {
    const pid = await webProject();
    const s = (await start(pid)).body;
    procs[0]!.push(toolUse('t1', 'mcp__mobpilot__web_goto', { url: 'https://app.leaders.test' }));
    procs[0]!.push(toolResult('t1', 'net::ERR_NAME_NOT_RESOLVED', true));
    procs[0]!.push({ type: 'result', is_error: true, result: 'The browser could not open the page', total_cost_usd: 0.02 });

    await vi.waitFor(async () => expect((await nodeOf(s.id))?.issues.map((i) => i.kind)).toContain('error'));
    const details = (await call<AgentDetails>('GET', `/orchestrator/sessions/${pid}/${s.id}`)).body;

    expect(details.problems.map((p) => [p.kind, p.tool, p.message])).toEqual([
      ['error', undefined, 'The browser could not open the page'],
      ['tool', 'web_goto', 'net::ERR_NAME_NOT_RESOLVED'],
    ]);
  });
});

describe('telemetry', () => {
  it('should add up the cost and tokens of every turn and keep them on the session', async () => {
    const pid = await webProject();
    const s = (await start(pid)).body;
    procs[0]!.push(turnEnd(0.05));
    await vi.waitFor(async () => expect((await session(pid, s.id)).session.status).toBe('done'));
    await call('POST', `/projects/${pid}/sessions/${s.id}/messages`, { text: 'Next' });
    procs[0]!.push(turnEnd(0.08));

    await vi.waitFor(async () => expect((await session(pid, s.id)).session.stats?.turns).toBe(2));
    const stats = (await session(pid, s.id)).session.stats!;
    expect(stats.costUsd).toBeCloseTo(0.08, 5);
    expect(stats.tokens).toEqual({ input: 200, output: 40, cacheRead: 0, cacheWrite: 0 });
  });
});

describe('helpers (Claude Code sub-agents)', () => {
  it('should follow a background helper to its end and flag one that drives the browser', async () => {
    const pid = await webProject();
    const s = (await start(pid)).body;
    const task = { type: 'system', task_id: 'a1', tool_use_id: 'ag1' };
    procs[0]!.push(toolUse('ag1', 'Agent', { description: 'Read the release notes', subagent_type: 'general-purpose' }));
    procs[0]!.push({ ...task, subtype: 'task_started', description: 'Read the release notes', subagent_type: 'general-purpose', is_backgrounded: true });
    procs[0]!.push({ ...toolResult('ag1', 'Async agent launched successfully.'), tool_use_result: { isAsync: true, status: 'async_launched' } });
    procs[0]!.push({ ...toolUse('r1', 'Read', { file_path: 'notes.md' }), parent_tool_use_id: 'ag1' });
    procs[0]!.push({ ...toolResult('r1', 'Release 2.3'), parent_tool_use_id: 'ag1' });

    await vi.waitFor(async () => expect((await nodeOf(s.id))?.stats?.helpers).toEqual([
      expect.objectContaining({ id: 'ag1', type: 'general-purpose', description: 'Read the release notes', status: 'running', background: true, steps: 1 }),
    ]));
    // Its own steps don't count as the agent's.
    expect((await nodeOf(s.id))!.stats!.toolCalls).toBe(1);

    procs[0]!.push({ ...toolUse('w1', 'mcp__mobpilot__web_act', { tab: 'admin-panel' }), parent_tool_use_id: 'ag1' });
    procs[0]!.push({ ...task, subtype: 'task_notification', status: 'completed', summary: '3 changes: login, members, reports' });

    await vi.waitFor(async () => expect((await nodeOf(s.id))?.stats?.helpers[0]).toMatchObject({ status: 'done', summary: '3 changes: login, members, reports', steps: 2 }));
    expect((await nodeOf(s.id))!.issues.map((i) => i.kind)).toEqual(['helper-drove']);
  });
});

describe('the tree', () => {
  it('should show working agents under their project and filter by view', async () => {
    const a = await webProject('Leaders');
    const b = await webProject('Shop');
    const working = (await start(a)).body;
    const done = (await start(b)).body;
    procs[1]!.push(turnEnd(0.01));
    await vi.waitFor(async () => expect((await session(b, done.id)).session.status).toBe('done'));

    const all = await tree();
    expect(all.projects.map((p) => p.name).sort()).toEqual(['Leaders', 'Shop']);
    expect(all.counts).toMatchObject({ working: 1, waiting: 0, problems: 0, queued: 0 });

    const now = await tree('working');
    expect(now.projects.map((p) => p.name)).toEqual(['Leaders']);
    expect(agentsIn(now).map((n) => n.id)).toEqual([working.id]);
    expect(agentsIn(now)[0]).toMatchObject({ kind: 'agent', title: 'Test the login', mode: 'explore', status: 'running', live: true });
  });

  it('should group a team under one node, lead first, with its members and hand-offs', async () => {
    const pid = await webProject();
    const store = srv.ctx.store;
    const at = new Date().toISOString();
    const lead = await store.createSession({ projectId: pid, title: 'Release 2.3', mode: 'kickoff', status: 'done', role: 'lead', parentId: 'team_x' });
    const user = await store.createSession({ projectId: pid, title: 'Web app · Release 2.3', mode: 'kickoff', status: 'done', role: 'member', parentId: 'team_x', surface: { kind: 'web', tab: 'web-app' }, stats: { lastActivityAt: at, costUsd: 0.4, tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, turns: 1, toolCalls: 5, toolErrors: 0, errorStreak: 0, helpers: [] } });
    const admin = await store.createSession({ projectId: pid, title: 'Admin panel · Release 2.3', mode: 'kickoff', status: 'error', role: 'member', parentId: 'team_x', surface: { kind: 'web', tab: 'admin-panel' }, issues: [{ kind: 'error', message: 'Crashed', at }] });
    await store.teams.put({
      id: 'team_x', projectId: pid, title: 'Release 2.3', mode: 'kickoff', surfaces: ['web-app', 'admin-panel'], leadId: lead.id,
      members: [{ sessionId: admin.id, surface: 'admin-panel' }, { sessionId: user.id, surface: 'web-app' }], status: 'running', createdAt: at, updatedAt: at,
    });
    await store.appendHandoff(pid, { id: 'h1', teamId: 'team_x', fromSession: admin.id, fromSurface: 'admin-panel', toSurface: 'web-app', title: 'Member approved', check: 'Sign in as the member', status: 'open', createdAt: at });
    await store.appendHandoff(pid, { id: 'h1', teamId: 'team_x', fromSession: admin.id, fromSurface: 'admin-panel', toSurface: 'web-app', title: 'Member approved', check: 'Sign in as the member', status: 'passed', createdAt: at, answeredAt: at });

    const team = (await tree()).projects[0]!.nodes.find((n): n is TeamNode => n.kind === 'team')!;

    expect(team.children.map((c) => c.id)).toEqual([lead.id, admin.id, user.id]);
    expect(team.children[1]!.surface).toEqual({ key: 'admin-panel', name: 'Admin panel' });
    expect(team).toMatchObject({ status: 'error', costUsd: 0.4, issues: 1, handoffs: { open: 0, passed: 1, failed: 0, blocked: 0 } });
    expect(team.surfaces.map((s) => s.name)).toEqual(['Web app', 'Admin panel']);
    // The member's review pane lists its own hand-offs.
    expect((await call<AgentDetails>('GET', `/orchestrator/sessions/${pid}/${user.id}`)).body.handoffs.map((h) => h.status)).toEqual(['passed']);
  });

  it("should derive a team's status from its lead and members", () => {
    expect(teamStatus({ status: 'planning' }, [{ status: 'running', role: 'lead' }])).toBe('planning');
    expect(teamStatus({ status: 'running' }, [{ status: 'running', role: 'lead' }, { status: 'queued', role: 'member' }])).toBe('running');
    expect(teamStatus({ status: 'running' }, [{ status: 'done', role: 'lead' }, { status: 'interrupted', role: 'member' }])).toBe('interrupted');
    expect(teamStatus({ status: 'running' }, [{ status: 'done', role: 'member' }, { status: 'done', role: 'member' }])).toBe('done');
    expect(teamStatus({ status: 'stopped' }, [{ status: 'done', role: 'member' }])).toBe('stopped');
  });
});

describe('restart', () => {
  it('should mark agents cut off by a restart as interrupted, and carry one on with a message', async () => {
    const pid = await webProject();
    const cut = await srv.ctx.store.createSession({ projectId: pid, title: 'Cut off', mode: 'explore', status: 'running', claudeSessionId: 'claude-old' });
    srv.ctx.agents.stopAll();
    await srv.app.close();

    await boot();

    const { session: s, events: evs } = await session(pid, cut.id);
    expect(s.status).toBe('interrupted');
    expect(s.issues).toEqual([expect.objectContaining({ kind: 'interrupted' })]);
    expect(evs.at(-1)).toMatchObject({ kind: 'status', status: 'interrupted' });
    expect((await tree('attention')).counts.problems).toBe(1);

    expect((await call('POST', `/projects/${pid}/sessions/${cut.id}/messages`, { text: 'Carry on' })).status).toBe(200);
    await vi.waitFor(async () => expect((await session(pid, cut.id)).session.status).toBe('running'));
    expect((await nodeOf(cut.id))!.issues).toEqual([]);
  });
});
