import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebPerfReport } from '@mobpilot/shared';

// The live browser is faked: these tests check the routes' contract, not Chrome.
const acts: unknown[] = [];
const report: WebPerfReport = {
  timestamp: 't', url: 'https://shop.test/', driver: 'agent-browser', vitals: { lcpMs: 900 }, failedRequests: [],
  requestCount: 3, noResponseCount: 0, requestsSince: 's', unavailable: { inpMs: 'no interaction' },
};
const fakeBrowser = {
  isRunning: () => true, ensure: async () => undefined, url: () => 'https://shop.test/', title: async () => 'Shop', viewport: { width: 1280, height: 800 },
  activeTabKey: () => 'web-app', openTabs: () => [{ key: 'web-app', url: 'https://shop.test/', active: true }], openTab: async () => undefined,
  driver: () => ({ driver: 'agent-browser' }),
  ariaSnapshot: async () => '- button "Pay" [ref=e3]',
  boundingBox: async () => ({ x: 10, y: 20, width: 100, height: 40 }),
  act: async (target: unknown, action: unknown) => { acts.push({ target, action }); return 'click ok (ref e3)'; },
  performance: async () => report,
};
vi.mock('@mobpilot/web-runner', async (orig) => ({ ...(await orig<typeof import('@mobpilot/web-runner')>()), liveBrowser: () => fakeBrowser }));

const { createServer } = await import('./server');
type Srv = Awaited<ReturnType<typeof createServer>>;
const H = { 'x-mobpilot-token': 'test-token' };
let dir: string;
let srv: Srv;
let pid: string;

beforeEach(async () => {
  acts.length = 0;
  dir = await mkdtemp(join(tmpdir(), 'mp-webdrv-'));
  srv = await createServer({ workspaceRoot: dir, token: 'test-token', apiBaseUrl: 'http://127.0.0.1:0', watchIntervalMs: 60_000, runtime: { runtimeDir: join(dir, 'rt'), nodeBin: process.execPath } });
  const r = await srv.app.inject({ method: 'POST', url: '/api/v1/projects', headers: H, payload: { name: 'Shop', platform: 'web', startUrl: 'https://shop.test/' } });
  pid = r.json().id;
});
afterEach(async () => {
  await srv.app.close();
  await rm(dir, { recursive: true, force: true });
});

describe('web routes with the agent-browser driver', () => {
  it('returns the snapshot with its refs and says which driver read it', async () => {
    const r = await srv.app.inject({ url: `/api/v1/web/${pid}/snapshot`, headers: H });
    expect(r.json()).toMatchObject({ snapshot: '- button "Pay" [ref=e3]', driver: 'agent-browser' });
  });

  it('passes a ref target through to the browser', async () => {
    const r = await srv.app.inject({ method: 'POST', url: `/api/v1/web/${pid}/act`, headers: H, payload: { target: { ref: 'e3' }, action: 'click' } });
    expect(r.statusCode).toBe(200);
    expect(acts).toEqual([{ target: { ref: 'e3' }, action: { type: 'click', value: undefined } }]);
  });

  it('serves the performance report as measured', async () => {
    const r = await srv.app.inject({ url: `/api/v1/web/${pid}/performance`, headers: H });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual(report);
  });

  it('refuses a driver value Settings does not know', async () => {
    const bad = await srv.app.inject({ method: 'PUT', url: '/api/v1/settings', headers: H, payload: { webDriver: 'selenium' } });
    expect(bad.statusCode).toBe(400);
    const ok = await srv.app.inject({ method: 'PUT', url: '/api/v1/settings', headers: H, payload: { webDriver: 'playwright', phoneDriver: 'adb' } });
    expect(ok.statusCode).toBe(200);
  });
});
