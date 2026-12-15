import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdbClient, DeviceEngine } from '@mobpilot/core-engine';
import type { Handoff, OrchestratorTree, Session, StoredEvent, Team, TeamNode } from '@mobpilot/shared';
import { createServer, type MobPilotServer } from './server';
import { redactSecrets } from './services/teams';
import { fakeClaude, turnEnd, type FakeProc } from './testing/fake-claude';

const H = { 'x-mobpilot-token': 'test-token' };
let dir: string;
let srv: MobPilotServer;
let procs: FakeProc[];
let pid: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mp-team-'));
  const fake = fakeClaude();
  procs = fake.procs;
  srv = await createServer({
    workspaceRoot: dir, token: 'test-token', apiBaseUrl: 'http://127.0.0.1:0',
    engine: new DeviceEngine(new AdbClient(async () => Buffer.from('List of devices attached\n'))), watchIntervalMs: 60_000,
    runtime: { runtimeDir: join(dir, 'rt'), nodeBin: process.execPath },
    agent: { mcpServerPath: '/x.mjs', mcpRuntimeCommand: process.execPath, defaultClaudeBin: 'claude' },
    agentRunner: fake.runner,
  });
  pid = (await call<{ id: string }>('POST', '/projects', {
    name: 'Leaders100', platform: 'web', module: 'GEN',
    webUrls: [{ kind: 'web', url: 'https://leaders.test/signin' }, { kind: 'admin', url: 'https://admin.leaders.test/signin' }],
  })).body.id;
});

afterEach(async () => {
  srv.ctx.agents.stopAll();
  await srv.app.close();
  // The stopped agents wind down (their last status) before their folder goes.
  await srv.ctx.agents.settled();
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

async function call<T = unknown>(method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown): Promise<{ status: number; body: T }> {
  const r = await srv.app.inject({ method, url: `/api/v1${url}`, headers: H, ...(payload !== undefined ? { payload: payload as object } : {}) });
  return { status: r.statusCode, body: (r.body ? r.json() : null) as T };
}

const startTeam = (surfaces = ['web-app', 'admin-panel'], mode = 'kickoff') =>
  call<Session & { error?: string }>('POST', `/projects/${pid}/sessions`, { mode, goal: 'Release 2.3', team: { surfaces } });

/** Starts a team and its two members, as the lead would after approval. */
async function runningTeam(): Promise<{ lead: Session; team: Team; user: Session; admin: Session }> {
  const lead = (await startTeam()).body;
  const r = await call<{ team: Team }>('POST', '/mcp/team/start', {
    projectId: pid, sessionId: lead.id, shared: 'Plan: admin approves members; the web app shows them. Admin login: qa.admin@test.dev password: Secret1',
    members: [{ surface: 'admin-panel', modules: ['AMEMBERS'], brief: 'Approve QA Tester' }, { surface: 'web-app', modules: ['WAUTH'] }],
  });
  expect(r.status).toBe(200);
  const sessions = (await call<Session[]>('GET', `/projects/${pid}/sessions`)).body;
  const by = (tab: string) => sessions.find((s) => s.surface?.kind === 'web' && s.surface.tab === tab)!;
  return { lead, team: r.body.team, admin: by('admin-panel'), user: by('web-app') };
}

const send = (from: Session, body: Record<string, unknown>) => call<{ handoff: Handoff; error?: string }>('POST', '/mcp/handoffs', { projectId: pid, sessionId: from.id, ...body });
const events = async (s: Session) => (await call<{ events: StoredEvent[] }>('GET', `/projects/${pid}/sessions/${s.id}`)).body.events;

describe('starting a team run', () => {
  it('should refuse a split it cannot make', async () => {
    expect((await startTeam(['web-app'])).status).toBe(400);
    const unknown = await startTeam(['web-app', 'billing']);
    expect(unknown.body.error).toMatch(/no surface "billing"\. Its surfaces: web-app \(Web app\), admin-panel \(Admin panel\)/);
    const phone = await startTeam(['web-app', 'app']);
    expect(phone.body.error).toMatch(/no surface "app"/);
    expect((await call<{ error: string }>('POST', `/projects/${pid}/sessions`, { mode: 'chat', goal: 'x', team: { surfaces: ['web-app', 'admin-panel'] } })).body.error).toMatch(/runs as one agent/);
  });

  it('should start only the lead, with no driving and a plan-by-surface brief', async () => {
    const lead = (await startTeam()).body;

    expect(lead).toMatchObject({ role: 'lead', mode: 'kickoff', title: 'Release 2.3' });
    expect(procs).toHaveLength(1);
    expect(procs[0]!.mcpEnv).toMatchObject({ MOBPILOT_ROLE: 'lead', MOBPILOT_TEAM_ID: lead.parentId });
    expect(procs[0]!.mcpEnv['MOBPILOT_WEB_TAB']).toBeUndefined();
    expect(procs[0]!.prompt).toContain('Lead of a team run on web-app = Web app https://leaders.test/signin; admin-panel = Admin panel https://admin.leaders.test/signin');
    expect(procs[0]!.prompt).toContain('**Mode:** TEAM RUN, LEAD (kickoff). Read the team-runs section');
    const team = (await call<OrchestratorTree>('GET', '/orchestrator')).body.projects[0]!.nodes[0] as TeamNode;
    expect(team).toMatchObject({ kind: 'team', status: 'planning', surfaces: [{ key: 'web-app', name: 'Web app' }, { key: 'admin-panel', name: 'Admin panel' }] });
    expect(team.children.map((c) => c.role)).toEqual(['lead']);
  });

  it('should let only the lead start the members, once, each on its own portal with its share of the plan', async () => {
    const { lead, team, admin, user } = await runningTeam();

    expect(team.members.map((m) => m.surface)).toEqual(['admin-panel', 'web-app']);
    expect(admin).toMatchObject({ role: 'member', title: 'Admin panel · Release 2.3', parentId: lead.parentId });
    const adminProc = procs.find((p) => p.mcpEnv['MOBPILOT_SESSION_ID'] === admin.id)!;
    expect(adminProc.mcpEnv).toMatchObject({ MOBPILOT_ROLE: 'member', MOBPILOT_WEB_TAB: 'admin-panel', MOBPILOT_SURFACE: 'admin-panel' });
    expect(adminProc.prompt).toContain('Admin panel only: admin-panel = https://admin.leaders.test/signin (its own browser and sign-in). Teammates test at the same time: Web app.');
    expect(adminProc.prompt).toContain('## Your modules\nAMEMBERS');
    expect(adminProc.prompt).toContain("## The lead's note for you\nApprove QA Tester");
    expect(adminProc.prompt).toContain('## From the lead (the run\'s plan)\nPlan: admin approves members');

    expect((await call('POST', '/mcp/team/start', { projectId: pid, sessionId: lead.id, members: [{ surface: 'web-app' }] })).status).toBe(409);
    expect((await call('POST', '/mcp/team/start', { projectId: pid, sessionId: user.id, members: [{ surface: 'web-app' }] })).status).toBe(403);
  });
});

describe('hand-offs between members', () => {
  it('should hand a check to the other portal, show it in both timelines, and let that agent take and answer it', async () => {
    const { admin, user } = await runningTeam();

    const sent = await send(admin, { to: 'web-app', title: 'Member QA Tester approved', check: 'Sign in as qa.tester@test.dev: the dashboard shows Active', data: 'member id 4821, password: Secret1' });

    expect(sent.status).toBe(200);
    expect(sent.body.handoff).toMatchObject({ fromSurface: 'admin-panel', toSurface: 'web-app', status: 'open', data: 'member id 4821, password: [redacted]' });
    await vi.waitFor(async () => expect((await events(user)).some((e) => e.kind === 'handoff')).toBe(true));
    expect((await events(admin)).some((e) => e.kind === 'handoff')).toBe(true);

    const inbox = await call<{ incoming: Handoff[]; sent: Handoff[] }>('GET', `/mcp/handoffs?projectId=${pid}&sessionId=${user.id}`);
    expect(inbox.body.incoming).toEqual([expect.objectContaining({ id: sent.body.handoff.id, status: 'taken', toSession: user.id })]);

    // The admin agent waits for the answer while the web-app agent checks.
    const waiting = call<{ handoff: Handoff }>('POST', `/mcp/handoffs/${sent.body.handoff.id}/wait`, { projectId: pid, sessionId: admin.id, ms: 20_000 });
    const answered = await call<{ handoff: Handoff }>('POST', `/mcp/handoffs/${sent.body.handoff.id}/answer`, { projectId: pid, sessionId: user.id, result: 'passed', note: 'Dashboard shows Active' });
    expect(answered.body.handoff.status).toBe('passed');
    expect((await waiting).body.handoff).toMatchObject({ status: 'passed', note: 'Dashboard shows Active' });

    const tree = (await call<OrchestratorTree>('GET', '/orchestrator')).body.projects[0]!.nodes[0] as TeamNode;
    expect(tree.handoffs).toEqual({ open: 0, passed: 1, failed: 0, blocked: 0 });
  });

  it("should refuse a hand-off to one's own surface, and an answer from the wrong surface or given twice", async () => {
    const { admin, user } = await runningTeam();
    expect((await send(admin, { to: 'Admin panel', title: 't', check: 'c' })).body.error).toMatch(/your own surface/);
    const h = (await send(admin, { to: 'Web app', title: 'Approved', check: 'Check it' })).body.handoff;

    expect((await call('POST', `/mcp/handoffs/${h.id}/answer`, { projectId: pid, sessionId: admin.id, result: 'passed', note: 'x' })).status).toBe(403);
    expect((await call('POST', `/mcp/handoffs/${h.id}/answer`, { projectId: pid, sessionId: user.id, result: 'failed', note: 'Still pending', bugId: 'bug_1' })).status).toBe(200);
    expect((await call('POST', `/mcp/handoffs/${h.id}/answer`, { projectId: pid, sessionId: user.id, result: 'passed', note: 'x' })).status).toBe(409);
  });

  it('should keep secrets out of hand-offs', () => {
    expect(redactSecrets('password: Secret1, otp=123456, token is abc.def; email qa@test.dev')).toBe('password: [redacted], otp=[redacted], token is [redacted]; email qa@test.dev');
  });
});

describe('following and stopping a team', () => {
  it("should wake the lead's wait when a member finishes, and say when every agent has", async () => {
    const { lead, admin, user } = await runningTeam();
    const adminProc = procs.find((p) => p.mcpEnv['MOBPILOT_SESSION_ID'] === admin.id)!;
    const userProc = procs.find((p) => p.mcpEnv['MOBPILOT_SESSION_ID'] === user.id)!;
    const first = (await call<{ signature: string; done: boolean }>('GET', `/mcp/team?projectId=${pid}&sessionId=${lead.id}`)).body;

    const waiting = call<{ text: string; signature: string; done: boolean }>('POST', '/mcp/team/wait', { projectId: pid, sessionId: lead.id, ms: 20_000 });
    adminProc.push(turnEnd());
    const woke = (await waiting).body;

    expect(woke.signature).not.toBe(first.signature);
    expect(woke.text).toMatch(/- Admin panel \(admin-panel\): done\./);
    expect(woke.done).toBe(false);

    userProc.push(turnEnd());
    await vi.waitFor(async () => expect((await call<{ done: boolean; text: string }>('GET', `/mcp/team?projectId=${pid}&sessionId=${lead.id}`)).body.done).toBe(true));
  });

  it('should stop the lead and every member when the lead is stopped, and carry them on with resume', async () => {
    const { lead, admin, user } = await runningTeam();

    await call('POST', `/projects/${pid}/sessions/${lead.id}/stop`);

    const statuses = async () => Object.fromEntries((await call<Session[]>('GET', `/projects/${pid}/sessions`)).body.map((s) => [s.id, s.status]));
    await vi.waitFor(async () => expect(await statuses()).toEqual({ [lead.id]: 'stopped', [admin.id]: 'stopped', [user.id]: 'stopped' }));

    const r = await call<{ team: Team }>('POST', `/orchestrator/teams/${pid}/${lead.parentId}/resume`);
    expect(r.body.team.status).toBe('running');
    await vi.waitFor(async () => expect(Object.values(await statuses())).toEqual(['running', 'running', 'running']));
  });
});

describe('team regression passes', () => {
  it("should give each portal's agent only its own cases, a shared web case to one of them, and tell each when its share is done", async () => {
    await call('POST', `/projects/${pid}/testcases`, { cases: [
      { title: 'Admin approves a member', module: 'AMEM', moduleName: 'Admin – Members', platform: 'web', portal: 'admin-panel', steps: ['Click Approve'], expected: 'Approved', priority: 'Critical' },
      { title: 'User signs in', module: 'WAUTH', moduleName: 'Web – Sign in', platform: 'web', portal: 'Web app', steps: ['Sign in'], expected: 'Dashboard' },
      { title: 'Footer links', module: 'GEN', platform: 'web', steps: ['Open the footer'], expected: 'Links work', priority: 'Low' },
    ] });
    const modules = (await call<{ modules: Record<string, { portal?: string }> }>('GET', `/projects/${pid}`)).body.modules;
    expect(modules).toMatchObject({ AMEM: { portal: 'admin-panel' }, WAUTH: { portal: 'web-app' } });

    const started = await call<{ pass: { id: string; teamId?: string }; session: { status: string } }>('POST', `/projects/${pid}/regressions`, { team: { surfaces: ['web-app', 'admin-panel'] } });
    expect(started.status).toBe(200);
    expect(started.body.pass.teamId).toBeTruthy();
    const sessions = (await call<Session[]>('GET', `/projects/${pid}/sessions`)).body;
    const by = (tab: string) => sessions.find((s) => s.surface?.kind === 'web' && s.surface.tab === tab)!;
    const [user, admin] = [by('web-app'), by('admin-panel')];
    expect(sessions.filter((s) => s.role === 'lead')).toEqual([]);
    expect(procs.find((p) => p.mcpEnv['MOBPILOT_SESSION_ID'] === admin.id)!.prompt).toContain('REGRESSION PASS, your share');

    type Batch = { kind: string; share?: boolean; cases?: { code: string; title: string }[] };
    const next = async (s: Session) => (await call<Batch>('POST', '/mcp/regression/next', { projectId: pid, sessionId: s.id, limit: 20 })).body;
    const adminBatch = await next(admin);
    const userBatch = await next(user);

    expect(adminBatch.cases?.map((c) => c.title)).toEqual(['Admin approves a member', 'Footer links']);
    // The shared web case went to the admin agent first: the web-app agent does not get it too.
    expect(userBatch.cases?.map((c) => c.title)).toEqual(['User signs in']);

    for (const [s, batch] of [[admin, adminBatch], [user, userBatch]] as const) {
      for (const c of batch.cases ?? []) await call('PATCH', `/projects/${pid}/testcases/by-code/${c.code}`, { status: 'passed', actual: 'As expected', sessionId: s.id });
    }
    expect(await next(user)).toMatchObject({ kind: 'done', share: true });
  });
});
