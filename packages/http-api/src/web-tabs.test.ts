import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
type LiveEvent = { type: string; [k: string]: unknown };

// The live browsers are faked, one per portal like the real ones: these tests check the routes' contract, not Chrome.
const calls: string[] = [];
interface Fake { running: boolean; url: string; key?: string }
const portals = new Map<string, Fake>();
const fake = (portal = '') => {
  let f = portals.get(portal);
  if (!f) { f = { running: false, url: '' }; portals.set(portal, f); }
  const st = f;
  return {
    isRunning: () => st.running,
    ensure: async (url?: string, tab?: string) => { calls.push(`${portal}: ensure ${url}`); st.running = true; st.url = url ?? ''; st.key = tab; },
    activeTabKey: () => st.key,
    openTabs: () => (st.key ? [{ key: st.key, url: st.url, active: true }] : []),
    goto: async (url: string) => { calls.push(`${portal}: goto ${url}`); st.url = url; },
    url: () => st.url,
    title: async () => 'Page', viewport: { width: 1280, height: 800 }, driver: () => ({ driver: 'agent-browser' }),
    ariaSnapshot: async () => '- button "Approve" [ref=e1]',
    boundingBox: async () => ({ x: 0, y: 0, width: 10, height: 10 }),
    act: async () => { calls.push(`${portal}: act`); return 'click ok'; },
    console: (_limit: number, tab?: string) => { calls.push(`${portal}: console ${tab}`); return []; },
  };
};
vi.mock('@mobpilot/web-runner', async (orig) => ({
  ...(await orig<typeof import('@mobpilot/web-runner')>()),
  liveBrowser: (_pid: string, portal?: string) => fake(portal),
  liveBrowsers: () => [...portals].map(([portal]) => ({ portal, browser: fake(portal) })),
  closeLiveBrowser: async () => { calls.push('closeLiveBrowser'); portals.clear(); },
}));

const { createServer } = await import('./server');
const { ownerTab } = await import('./routes/web');
const { environmentLine } = await import('./services/bugs');
type Srv = Awaited<ReturnType<typeof createServer>>;
const H = { 'x-mobpilot-token': 'test-token' };
let dir: string;
let srv: Srv;
let pid: string;
const web = (path: string, method: 'GET' | 'POST' = 'GET', payload?: unknown, session?: string) =>
  srv.app.inject({ method, url: `/api/v1/web/${pid}${path}`, headers: { ...H, ...(session ? { 'x-mobpilot-session': session } : {}) }, ...(payload ? { payload } : {}) });

beforeEach(async () => {
  calls.length = 0; portals.clear();
  dir = await mkdtemp(join(tmpdir(), 'mp-webtabs-'));
  srv = await createServer({ workspaceRoot: dir, token: 'test-token', apiBaseUrl: 'http://127.0.0.1:0', watchIntervalMs: 60_000, runtime: { runtimeDir: join(dir, 'rt'), nodeBin: process.execPath } });
  const r = await srv.app.inject({ method: 'POST', url: '/api/v1/projects', headers: H, payload: {
    name: 'Shop', platform: 'android', appPackage: 'com.shop.app', env: 'Dev',
    webUrls: [{ kind: 'web', url: 'https://shop.test/' }, { kind: 'admin', url: 'https://shop.test/admin' }],
  } });
  pid = r.json().id;
});
afterEach(async () => {
  await srv.app.close();
  await rm(dir, { recursive: true, force: true });
});

describe('web portals, one browser each', () => {
  it('should start only the portal used, in its own browser, and list every portal', async () => {
    await web('/snapshot');

    expect(calls).toEqual(['web-app: ensure https://shop.test/']);
    const s = (await web('')).json();
    expect(s.activeTab).toBe('web-app');
    expect(s.tabs).toEqual([
      { key: 'web-app', name: 'Web app', url: 'https://shop.test/', open: true, active: true },
      { key: 'admin-panel', name: 'Admin panel', url: 'https://shop.test/admin', open: false, active: false },
    ]);
  });

  it('should open a portal for the Studio by key or name, and name the real portals when asked for another', async () => {
    const r = await web('/tab', 'POST', { tab: 'Admin panel' });

    expect(r.statusCode).toBe(200);
    expect(calls).toEqual(['admin-panel: ensure https://shop.test/admin']);
    expect(r.json()).toMatchObject({ activeTab: 'admin-panel', url: 'https://shop.test/admin' });
    const bad = await web('/tab', 'POST', { tab: 'billing' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toContain('web-app (Web app), admin-panel (Admin panel)');
  });

  it("should act in the portal named, without touching the other, and say which portal a snapshot is", async () => {
    await web('/snapshot');
    await web('/act?tab=admin-panel', 'POST', { target: { ref: 'e1' }, action: 'click' });

    expect(calls.slice(-2)).toEqual(['admin-panel: ensure https://shop.test/admin', 'admin-panel: act']);
    expect(portals.get('web-app')?.url).toBe('https://shop.test/');
    expect((await web('/snapshot')).json()).toMatchObject({ tab: { key: 'admin-panel', name: 'Admin panel' }, otherTabs: ['web-app'] });
  });

  it("should open a page of another portal in that portal's browser, so this one keeps its page", async () => {
    await web('/snapshot');
    await web('/goto', 'POST', { url: 'https://shop.test/admin/users' });
    // Not open yet: opened straight at the page, not at its start and then again.
    expect(calls.slice(-1)).toEqual(['admin-panel: ensure https://shop.test/admin/users']);
    expect(portals.get('web-app')?.url).toBe('https://shop.test/');

    await web('/goto', 'POST', { url: 'https://shop.test/products' });
    expect(calls.slice(-1)).toEqual(['web-app: goto https://shop.test/products']);
    // A relative path opens in the portal asked for.
    await web('/goto?tab=admin-panel', 'POST', { url: 'orders' });
    expect(calls.slice(-1)).toEqual(['admin-panel: goto https://shop.test/orders']);
  });

  it("should read one portal's console from that portal's browser", async () => {
    await web('/snapshot');
    await web('/console?tab=Admin%20panel');

    expect(calls.slice(-1)).toEqual(['admin-panel: console admin-panel']);
    expect((await web('/console?tab=nope')).statusCode).toBe(400);
  });

  it('should close the browsers when the project URLs change, and only then', async () => {
    await srv.app.inject({ method: 'PUT', url: `/api/v1/projects/${pid}`, headers: H, payload: { name: 'Shop 2' } });
    expect(calls).not.toContain('closeLiveBrowser');
    await srv.app.inject({ method: 'PUT', url: `/api/v1/projects/${pid}`, headers: H, payload: { webUrls: [{ kind: 'admin', url: 'https://shop.test/admin' }] } });
    expect(calls).toContain('closeLiveBrowser');
  });

  it("should put the agent's portal on the web action shown in the Studio", async () => {
    const events: LiveEvent[] = [];
    srv.ctx.live.subscribe((e) => { events.push(e as unknown as LiveEvent); });
    await web('/act?tab=admin-panel', 'POST', { target: { ref: 'e1' }, action: 'click' });
    expect(events.find((e) => e.type === 'web.action')).toMatchObject({ tab: 'admin-panel', target: pid });
  });

  it('should name the portal a web bug was found on', async () => {
    await web('/tab', 'POST', { tab: 'web-app' });
    const project = await srv.ctx.store.getProject(pid);

    expect(await environmentLine(srv.ctx, project, undefined, 'web', 'admin-panel')).toBe('Web · https://shop.test/admin (Admin panel) · Chromium (Playwright) · Dev');
    // Without a portal named, the one used last.
    expect(await environmentLine(srv.ctx, project, undefined, 'web')).toBe('Web · https://shop.test/ (Web app) · Chromium (Playwright) · Dev');
  });
});

describe('who may drive a portal', () => {
  const member = (tab: string) => srv.ctx.store.createSession({ projectId: pid, title: `${tab} agent`, mode: 'explore', status: 'running', role: 'member', parentId: 'team_1', surface: { kind: 'web', tab } });

  it("should keep a team member on its own portal: it is the default, and another portal is refused", async () => {
    const admin = await member('admin-panel');

    await web('/act', 'POST', { target: { ref: 'e1' }, action: 'click' }, admin.id);
    expect(calls.slice(-1)).toEqual(['admin-panel: act']);

    const other = await web('/act?tab=web-app', 'POST', { target: { ref: 'e1' }, action: 'click' }, admin.id);
    expect(other.statusCode).toBe(409);
    expect(other.json().error).toMatch(/You test the Admin panel only\. Web app has its own agent in this run: hand the check to it with send_handoff/);
    // Reading the page is not driving it.
    expect((await web('/act?tab=web-app', 'POST', { target: { ref: 'e1' }, action: 'text' }, admin.id)).statusCode).toBe(200);
  });

  it('should refuse an agent on a portal another working agent holds, but never the user', async () => {
    const holder = await member('web-app');
    srv.ctx.orchestrator.locks.take([`web:${pid}:web-app`], { sessionId: holder.id, projectId: pid });
    const single = await srv.ctx.store.createSession({ projectId: pid, title: 'Single', mode: 'chat', status: 'running' });

    const refused = await web('/goto', 'POST', { url: 'https://shop.test/cart' }, single.id);

    expect(refused.statusCode).toBe(409);
    expect(refused.json().error).toMatch(/^Web app is being tested by "web-app agent" right now/);
    expect((await web('/goto', 'POST', { url: 'https://shop.test/cart' })).statusCode).toBe(200);
  });

  it("should refuse a team run's lead any driving", async () => {
    const lead = await srv.ctx.store.createSession({ projectId: pid, title: 'Lead', mode: 'kickoff', status: 'running', role: 'lead', parentId: 'team_1' });

    const r = await web('/act?tab=web-app', 'POST', { target: { ref: 'e1' }, action: 'click' }, lead.id);

    expect(r.statusCode).toBe(403);
    expect(r.json().error).toMatch(/lead plans and follows its agents/);
  });
});

describe('ownerTab', () => {
  const tabs = [
    { key: 'web-app', name: 'Web app', url: 'https://shop.test/' },
    { key: 'admin-panel', name: 'Admin panel', url: 'https://shop.test/admin' },
    { key: 'vendor-portal', name: 'Vendor portal', url: 'https://vendors.test/' },
  ];
  it('picks the tab whose path the page is under, the longest first', () => {
    expect(ownerTab('https://shop.test/admin/users?page=2', tabs)?.key).toBe('admin-panel');
    expect(ownerTab('https://shop.test/administrator', tabs)?.key).toBe('web-app');
    expect(ownerTab('https://vendors.test/orders', tabs)?.key).toBe('vendor-portal');
  });
  it('picks no tab for another site', () => {
    expect(ownerTab('https://elsewhere.test/', tabs)).toBeUndefined();
  });
});
