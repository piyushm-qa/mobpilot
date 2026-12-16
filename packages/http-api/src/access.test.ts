import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdbClient, DeviceEngine } from '@mobpilot/core-engine';
import { SIGNED_OUT_API_ERROR, type Session } from '@mobpilot/shared';
import { createServer, type MobPilotServer } from './server';
import { fakeClaude, type FakeProc } from './testing/fake-claude';

const TOKEN = 'test-token';
const H = { 'x-mobpilot-token': TOKEN };

let dir: string;
let srv: MobPilotServer;
let procs: FakeProc[];
let open: boolean;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mp-access-'));
  const fake = fakeClaude();
  procs = fake.procs;
  open = true;
  srv = await createServer({
    workspaceRoot: dir, token: TOKEN, apiBaseUrl: 'http://127.0.0.1:0',
    engine: new DeviceEngine(new AdbClient(async () => Buffer.from('List of devices attached\n'))), watchIntervalMs: 60_000,
    runtime: { runtimeDir: join(dir, 'rt'), nodeBin: process.execPath },
    agent: { mcpServerPath: '/x.mjs', mcpRuntimeCommand: process.execPath, defaultClaudeBin: 'claude' },
    agentRunner: fake.runner,
    access: { isOpen: () => open },
  });
});

afterEach(async () => {
  srv.ctx.agents.stopAll();
  await srv.app.close();
  await srv.ctx.agents.settled();
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

const call = async <T = unknown>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown, headers: Record<string, string> = H) => {
  const r = await srv.app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}) });
  return { status: r.statusCode, body: (r.body ? r.json() : null) as T };
};

async function webProject(): Promise<string> {
  const r = await call<{ id: string }>('POST', '/api/v1/projects', {
    name: 'Leaders', platform: 'web', webUrls: [{ kind: 'web', url: 'https://app.leaders.test/signin' }, { kind: 'admin', url: 'https://admin.leaders.test/signin' }],
  });
  expect(r.status).toBe(200);
  return r.body.id;
}

const statusOf = async (pid: string, sid: string) => (await call<{ session: Session }>('GET', `/api/v1/projects/${pid}/sessions/${sid}`)).body.session.status;

describe('the local API while MobPilot is signed out', () => {
  it('refuses every call but the health check, for the window and the agents alike', async () => {
    const pid = await webProject();
    open = false;
    for (const [method, url] of [
      ['GET', '/api/v1/projects'], ['GET', '/api/v1/settings'], ['GET', `/api/v1/projects/${pid}/bugs`],
      ['POST', `/api/v1/projects/${pid}/sessions`], ['GET', '/api/v1/events'], ['GET', `/api/v1/devices`],
    ] as const) {
      const r = await call<{ error: string; code: string }>(method, url, method === 'POST' ? { mode: 'explore', goal: 'x' } : undefined);
      expect([url, r.status, r.body]).toEqual([url, 403, { error: SIGNED_OUT_API_ERROR, code: 'signed_out' }]);
    }
    // Agents send their session in a header; it changes nothing.
    expect((await call('GET', '/api/v1/projects', undefined, { ...H, 'x-mobpilot-source': 'agent', 'x-mobpilot-session': 's1' })).status).toBe(403);
    expect((await call('GET', '/api/v1/health')).status).toBe(200);
    // The token check still comes first: a caller without it learns nothing.
    expect((await call('GET', '/api/v1/projects', undefined, {})).status).toBe(401);
    expect(procs).toHaveLength(0);

    open = true;
    expect((await call('GET', '/api/v1/projects')).status).toBe(200);
  });

  it('stops a running agent as stopped, so it can carry on after signing in again', async () => {
    const pid = await webProject();
    const s = (await call<Session>('POST', `/api/v1/projects/${pid}/sessions`, { mode: 'explore', goal: 'Test the login' })).body;
    await vi.waitFor(() => expect(procs).toHaveLength(1));
    expect(srv.busy()).toBe(true);

    open = false;
    await srv.suspend();
    expect(srv.busy()).toBe(false);

    open = true;
    expect(await statusOf(pid, s.id)).toBe('stopped');
  });

  it('does not start a queued team member when a slot frees while signed out', async () => {
    await call('PUT', '/api/v1/settings', { orchestrator: { maxPerProject: 1 } });
    const pid = await webProject();
    await call<Session>('POST', `/api/v1/projects/${pid}/sessions`, { mode: 'explore', goal: 'User side' });
    const member = await srv.ctx.agents.start({
      projectId: pid, mode: 'explore', goal: 'Admin side', role: 'member', parentId: 'team_1',
      surface: { kind: 'web', tab: 'admin-panel' }, prompt: 'MEMBER BRIEF',
    });
    expect(member.status).toBe('queued');

    open = false;
    await srv.suspend();
    await new Promise((r) => setTimeout(r, 100));
    expect(procs).toHaveLength(1);

    open = true;
    expect(await statusOf(pid, member.id)).toBe('queued');
  });
});
