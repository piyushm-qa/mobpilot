import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AdbClient, DeviceEngine } from '@mobpilot/core-engine';
import type { ProcessRunner } from '@mobpilot/ai-orchestrator';
import type { Project } from '@mobpilot/shared';
import { createServer, type MobPilotServer } from './server';

const TOKEN = 'test-token';
const H = { 'x-mobpilot-token': TOKEN };
let dir: string;
let srv: MobPilotServer;
let prompts: string[];

const fakeClaude: ProcessRunner = (_cmd, _args, stdin) => {
  prompts.push(stdin);
  async function* lines(): AsyncGenerator<string> { yield JSON.stringify({ type: 'system', subtype: 'init', session_id: 'c' }); }
  return { lines: lines(), send: () => {}, endInput: () => {}, kill: () => {}, exited: new Promise(() => {}) };
};

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mp-urls-'));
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
  // Stop the fake agents first: a session still writing its events keeps the folder busy on Windows (EBUSY).
  srv.ctx.agents.stopAll();
  await srv.app.close();
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const call = async <T = Project>(method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown): Promise<{ status: number; body: T }> => {
  const r = await srv.app.inject({ method, url: `/api/v1${url}`, headers: H, ...(payload !== undefined ? { payload: payload as object } : {}) });
  return { status: r.statusCode, body: r.json() as T };
};
const android = { name: 'Farm', platform: 'android', appPackage: 'com.farm.app' };

describe('project web URLs', () => {
  it('keeps several URLs; the first is the main URL, duplicates are dropped', async () => {
    const p = (await call('POST', '/projects', { ...android, webUrls: [
      { kind: 'web', url: 'https://app.farm.example.com' },
      { kind: 'admin', url: 'https://admin.farm.example.com' },
      { kind: 'other', url: 'https://vendor.farm.example.com', label: 'Vendor portal' },
      { kind: 'web', url: 'https://app.farm.example.com/' },
    ] })).body;
    expect(p.startUrl).toBe('https://app.farm.example.com');
    expect(p.webUrls).toEqual([
      { kind: 'web', url: 'https://app.farm.example.com' },
      { kind: 'admin', url: 'https://admin.farm.example.com' },
      { kind: 'other', url: 'https://vendor.farm.example.com', label: 'Vendor portal' },
    ]);

    // Reordering changes the main URL; an empty list clears it.
    const re = (await call('PUT', `/projects/${p.id}`, { webUrls: [p.webUrls![1], p.webUrls![0]] })).body;
    expect(re.startUrl).toBe('https://admin.farm.example.com');
    const cleared = (await call('PUT', `/projects/${p.id}`, { webUrls: [] })).body;
    expect(cleared.startUrl).toBeUndefined();
    expect(cleared.webUrls).toEqual([]);
  });

  it('still accepts older clients that send only startUrl, without losing the other URLs', async () => {
    const p = (await call('POST', '/projects', { ...android, startUrl: 'https://admin.farm.example.com' })).body;
    expect(p.webUrls).toEqual([{ kind: 'admin', url: 'https://admin.farm.example.com' }]);
    await call('PUT', `/projects/${p.id}`, { webUrls: [...p.webUrls!, { kind: 'web', url: 'https://app.farm.example.com' }] });
    const moved = (await call('PUT', `/projects/${p.id}`, { startUrl: 'https://admin2.farm.example.com' })).body;
    expect(moved.webUrls).toEqual([{ kind: 'admin', url: 'https://admin2.farm.example.com' }, { kind: 'web', url: 'https://app.farm.example.com' }]);
    expect(moved.startUrl).toBe('https://admin2.farm.example.com');
    // Unrelated edits leave the URLs alone.
    expect((await call('PUT', `/projects/${p.id}`, { name: 'Farm 2' })).body.webUrls).toHaveLength(2);
  });

  it('rejects bad URLs and a web project without its site URL', async () => {
    expect((await call('POST', '/projects', { ...android, webUrls: [{ kind: 'web', url: 'ftp://files.example.com' }] })).status).toBe(400);
    expect((await call('POST', '/projects', { ...android, webUrls: [{ kind: 'nope', url: 'https://x.example.com' }] })).status).toBe(400);
    expect((await call('POST', '/projects', { ...android, webUrls: Array.from({ length: 11 }, (_, i) => ({ kind: 'other', url: `https://s${i}.example.com` })) })).status).toBe(400);
    const web = (await call('POST', '/projects', { name: 'Shop', platform: 'web', webUrls: [{ kind: 'web', url: 'https://shop.example.com' }] })).body;
    expect(web.startUrl).toBe('https://shop.example.com');
    expect((await call('PUT', `/projects/${web.id}`, { webUrls: [] })).status).toBe(400);
    expect((await call('POST', '/projects', { name: 'Shop', platform: 'web', webUrls: [] })).status).toBe(400);
  });

  it('reads projects saved before the list existed, and names every URL to the agent', async () => {
    const p = (await call('POST', '/projects', { ...android, startUrl: 'https://admin.farm.example.com' })).body;
    // Simulate an old project file: startUrl only.
    const file = join(dir, 'projects', p.id, 'project.json');
    const old = JSON.parse(await readFile(file, 'utf8')) as Project;
    delete old.webUrls;
    await writeFile(file, JSON.stringify(old));
    await call('PUT', `/projects/${p.id}`, { webUrls: [{ kind: 'web', url: 'https://app.farm.example.com' }, { kind: 'admin', url: 'https://admin.farm.example.com' }] });

    await call('POST', `/projects/${p.id}/sessions`, { mode: 'chat', goal: 'hi' });
    const prompt = JSON.parse(prompts[0]!).message.content as string;
    // One browser tab per URL, named by the key the agent switches with.
    expect(prompt).toContain('+ web: web tabs web-app = Web app https://app.farm.example.com; admin-panel = Admin panel https://admin.farm.example.com');
    expect(prompt).toContain('pass tab:"<key>" to a web tool to switch, it stays signed in and on its page');
    expect(prompt).not.toContain('web_goto opens the others');
  });
});

describe('web-only sessions for Android projects', () => {
  it('needs a web URL, never uses a device, and tells the agent to stay on the web', async () => {
    const bare = (await call('POST', '/projects', android)).body;
    const refused = await call<{ message?: string; error?: string }>('POST', `/projects/${bare.id}/sessions`, { mode: 'kickoff', target: 'web' });
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.body)).toContain('Add a web URL');
    expect(prompts).toHaveLength(0);

    const p = (await call('POST', '/projects', { ...android, webUrls: [{ kind: 'web', url: 'https://app.farm.example.com' }] })).body;
    const s = await call<{ id: string; target?: string; deviceId?: string }>('POST', `/projects/${p.id}/sessions`, { mode: 'kickoff', target: 'web', deviceId: 'emulator-5554' });
    expect(s.status).toBe(200);
    expect(s.body.target).toBe('web');
    expect(s.body.deviceId).toBeUndefined();
    const prompt = JSON.parse(prompts[0]!).message.content as string;
    expect(prompt).toContain('WEB ONLY this session (no device): Web version of the app https://app.farm.example.com');
    expect(prompt).toContain('do not use the device tools');

    // While it works, another agent can't take the same portal…
    const busy = await call<{ error: string; sessionId: string }>('POST', `/projects/${p.id}/sessions`, { mode: 'kickoff', deviceId: 'emulator-5554' });
    expect(busy.status).toBe(409);
    expect(busy.body.sessionId).toBe(s.body.id);
    await call('POST', `/projects/${p.id}/sessions/${s.body.id}/stop`);
    // …and once it stops, a normal session on the same project still targets the app.
    const app = await call<{ target?: string }>('POST', `/projects/${p.id}/sessions`, { mode: 'kickoff', deviceId: 'emulator-5554' });
    expect(app.body.target).toBeUndefined();
    expect(JSON.parse(prompts[1]!).message.content).toContain('Android app com.farm.app on device emulator-5554');
  });
});

describe('agent: view a saved screenshot', () => {
  it('returns image artifacts of the project as base64, and nothing else', async () => {
    const p = (await call('POST', '/projects', android)).body;
    const other = (await call('POST', '/projects', { ...android, name: 'Other' })).body;
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
    const shot = await srv.ctx.store.saveArtifact(p.id, 'screenshot', png, { ext: 'png', mime: 'image/png', label: 'Login failed' });
    const video = await srv.ctx.store.saveArtifact(p.id, 'video', Buffer.from('x'), { ext: 'mp4', mime: 'video/mp4' });

    const r = await call<{ id: string; label: string; mime: string; base64: string }>('GET', `/projects/${p.id}/artifacts/${shot.id}/image`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ id: shot.id, label: 'Login failed', mime: 'image/png' });
    expect(Buffer.from(r.body.base64, 'base64').equals(png)).toBe(true);

    expect((await call('GET', `/projects/${p.id}/artifacts/${video.id}/image`)).status).toBe(400);
    // Another project's id, a missing id or a path in place of an id never reach the file.
    expect((await call('GET', `/projects/${other.id}/artifacts/${shot.id}/image`)).status).toBe(404);
    expect((await call('GET', `/projects/${p.id}/artifacts/art_nope/image`)).status).toBe(404);
    expect((await call('GET', `/projects/${p.id}/artifacts/..%2F..%2Fproject/image`)).status).toBe(400);
  });
});

describe('test-case modules: names and App / Web platform', () => {
  const step = { steps: ['Tap **Log in**'], expected: 'Home opens' };
  it('records the name and platform the agent gives, never overwriting what is set, and keeps them off the case', async () => {
    const p = (await call('POST', '/projects', { ...android, webUrls: [{ kind: 'admin', url: 'https://admin.farm.example.com' }] })).body;
    const saved = await call<Record<string, unknown>[]>('POST', `/projects/${p.id}/testcases`, { cases: [
      { title: 'Verify farmer login', module: 'FAUTH', moduleName: 'Farmer app – Login', platform: 'app', ...step },
      { title: 'Verify admin login', module: 'AAUTH', moduleName: 'Admin panel – Login', platform: 'web', ...step },
    ] });
    expect(saved.status).toBe(200);
    expect(saved.body[0]).not.toHaveProperty('moduleName');
    expect(saved.body[0]).not.toHaveProperty('platform');
    // The user renames a module; a later batch from the agent does not undo it.
    expect((await call('PUT', `/projects/${p.id}/modules`, { modules: { FAUTH: { name: 'Farmer – Sign in' } } })).status).toBe(200);
    await call('POST', `/projects/${p.id}/testcases`, { cases: [{ title: 'Verify OTP', module: 'FAUTH', moduleName: 'Login', platform: 'web', ...step }] });
    const project = (await call('GET', `/projects/${p.id}`)).body;
    expect(project.modules).toEqual({ FAUTH: { name: 'Farmer – Sign in', platform: 'app' }, AAUTH: { name: 'Admin panel – Login', platform: 'web' } });

    // Clearing: empty name and null platform remove the entry.
    const cleared = (await call('PUT', `/projects/${p.id}/modules`, { modules: { AAUTH: { name: '', platform: null } } })).body;
    expect(cleared.modules).toEqual({ FAUTH: { name: 'Farmer – Sign in', platform: 'app' } });

    const csv = await srv.app.inject({ url: `/api/v1/projects/${p.id}/testcases.csv`, headers: H });
    const lines = csv.body.split('\n');
    expect(lines[0]).toContain('Module,Module name,Submodule,Role,Platform,');
    expect(lines.find((l) => l.includes('Verify farmer login'))).toContain('"FAUTH","Farmer – Sign in","","","Mobile"');
    // The OTP case was sent as web inside the app module: it keeps its own platform.
    expect(lines.find((l) => l.includes('Verify OTP'))).toContain('"FAUTH","Farmer – Sign in","","","Web"');
  });

  it('keeps mobile modules of a web project as Mobile, and saves the traceability fields', async () => {
    const p = (await call('POST', '/projects', { name: 'Leaders', platform: 'web', webUrls: [{ kind: 'web', url: 'https://portal.example.com' }] })).body;
    const trace = { submodule: 'Email registration', role: 'Young Entrepreneur', phase: 'Phase 1', release: 'Phase 1', sowRef: '§4.2.1', basis: 'sow' };
    const saved = await call<Record<string, unknown>[]>('POST', `/projects/${p.id}/testcases`, { cases: [
      { title: 'Verify sign up in the app', module: 'YEAUTH', moduleName: 'YE app – Sign in', platform: 'app', ...trace, ...step },
      { title: 'Verify sign up on the web', module: 'WYEAUTH', moduleName: 'YE web – Sign in', platform: 'web', ...trace, ...step },
      { title: 'Verify required markers', module: 'GEN', moduleName: 'Global', platform: 'web', basis: 'recommendation', notes: '', ...step },
      { title: 'Verify the same markers in the app', module: 'GEN', platform: 'both', ...step },
    ] });
    expect(saved.status).toBe(200);
    expect(saved.body[0]).toMatchObject(trace);
    expect(saved.body[2]).not.toHaveProperty('notes');
    expect(saved.body[3]).toMatchObject({ platform: 'both' });
    const project = (await call('GET', `/projects/${p.id}`)).body;
    expect(project.modules?.YEAUTH).toEqual({ name: 'YE app – Sign in', platform: 'app' });

    const csv = (await srv.app.inject({ url: `/api/v1/projects/${p.id}/testcases.csv`, headers: H })).body.split('\n');
    expect(csv[0]).toBe('Code,Title,Module,Module name,Submodule,Role,Platform,Phase,Release,SOW Reference,Requirement Classification,Type,Priority,Preconditions,Test Data,Steps,Expected,Status,Actual,Bug ID,Comments');
    expect(csv.find((l) => l.includes('Verify sign up in the app'))).toContain('"YEAUTH","YE app – Sign in","Email registration","Young Entrepreneur","Mobile","Phase 1","Phase 1","§4.2.1","Confirmed SOW"');
    expect(csv.find((l) => l.includes('Verify required markers'))).toContain('"Web","","","","QA recommendation"');
    expect(csv.find((l) => l.includes('Verify the same markers in the app'))).toContain('"Mobile + web"');

    // Editing a case: an empty field clears it, platform null goes back to the module's.
    const id = String(saved.body[3]!['id']);
    const edited = await call<Record<string, unknown>>('PUT', `/projects/${p.id}/testcases/${id}`, { platform: null, phase: 'Phase 2', sowRef: '' });
    expect(edited.body).toMatchObject({ phase: 'Phase 2' });
    expect(edited.body).not.toHaveProperty('platform');
    expect(edited.body).not.toHaveProperty('sowRef');
    expect((await call('POST', `/projects/${p.id}/testcases`, { cases: [{ title: 't', basis: 'maybe', ...step }] })).status).toBe(400);
  });

  it('rejects bad module codes, long names and unknown platforms', async () => {
    const p = (await call('POST', '/projects', android)).body;
    expect((await call('PUT', `/projects/${p.id}/modules`, { modules: { _x: { name: 'x' } } })).status).toBe(400);
    expect((await call('PUT', `/projects/${p.id}/modules`, { modules: { FAUTH: { name: 'x'.repeat(81) } } })).status).toBe(400);
    expect((await call('PUT', `/projects/${p.id}/modules`, { modules: { FAUTH: { platform: 'ios' } } })).status).toBe(400);
    expect((await call('POST', `/projects/${p.id}/testcases`, { cases: [{ title: 't', module: 'FAUTH', platform: 'tv', ...step }] })).status).toBe(400);
  });

  it('generates app-only or web-only cases on request, and both as separate modules by default', async () => {
    const sow = { name: 'SOW.html', mime: 'text/html', base64: Buffer.from('<h1>Scope</h1><p>Farmer login</p>').toString('base64') };
    // Any project can have both: the scope of work decides, not the project type.
    const bare = (await call('POST', '/projects', android)).body;
    await call('POST', `/projects/${bare.id}/docs`, sow);
    expect((await call('POST', `/projects/${bare.id}/testcases/generate`, {})).status).toBe(200);
    const first = JSON.parse(prompts.at(-1)!).message.content as string;
    expect(first).toContain('When the documents cover a mobile app and a website or web portal, write each surface\'s cases as separate modules');
    expect(first).toContain('every case traced to its section, phase and requirement classification');

    const p = (await call('POST', '/projects', { ...android, name: 'Farm 2', webUrls: [{ kind: 'admin', url: 'https://admin.farm.example.com' }] })).body;
    await call('POST', `/projects/${p.id}/docs`, sow);
    expect((await call('POST', `/projects/${p.id}/testcases/generate`, { platform: 'web' })).status).toBe(200);
    const goal = JSON.parse(prompts.at(-1)!).message.content as string;
    expect(goal).toContain('Write cases for the web side only (platform "web") (Admin panel https://admin.farm.example.com): not for the mobile app.');
  });
});

describe('security testing sessions', () => {
  it('starts a Security testing session that follows the security-tester and playbook Security sections', async () => {
    const p = (await call('POST', '/projects', { ...android, webUrls: [{ kind: 'admin', url: 'https://admin.farm.example.com' }] })).body;
    const s = await call<{ mode: string; title: string }>('POST', `/projects/${p.id}/sessions`, { mode: 'security', deviceId: 'emulator-5554' });
    expect(s.status).toBe(200);
    expect(s.body).toMatchObject({ mode: 'security', title: 'Security testing' });
    const prompt = JSON.parse(prompts[0]!).message.content as string;
    expect(prompt).toContain('SECURITY TESTING. Follow the security-tester section and the Security section of the QA playbook');
    expect(prompt).toContain('report a bug only with proof seen twice');
  });
});

describe('bugs: app or web', () => {
  it('saves the side of a bug for Android projects, defaulting to the app', async () => {
    const p = (await call('POST', '/projects', { ...android, webUrls: [{ kind: 'admin', url: 'https://admin.farm.example.com' }] })).body;
    const fields = { title: 'Logout keeps the session', steps: ['Log out'], expected: 'Login page', actual: 'Dashboard' };
    const web = (await call<{ surface?: string; environment: string }>('POST', `/projects/${p.id}/bugs`, { ...fields, surface: 'web' })).body;
    expect(web.surface).toBe('web');
    expect(web.environment).toMatch(/^Web · /);
    expect((await call<{ surface?: string }>('POST', `/projects/${p.id}/bugs`, fields)).body.surface).toBe('app');
    expect((await call('POST', `/projects/${p.id}/bugs`, { ...fields, surface: 'ios' })).status).toBe(400);
    const site = (await call('POST', '/projects', { name: 'Shop', platform: 'web', webUrls: [{ kind: 'web', url: 'https://shop.example.com' }] })).body;
    expect((await call<{ surface?: string }>('POST', `/projects/${site.id}/bugs`, { ...fields, surface: 'app' })).body.surface).toBeUndefined();
  });
});

describe('bug report export: one side only', () => {
  it('exports only the App or only the Web bugs when asked', async () => {
    const p = (await call('POST', '/projects', { ...android, webUrls: [{ kind: 'admin', url: 'https://admin.farm.example.com' }] })).body;
    const fields = { steps: ['Open'], expected: 'Works', actual: 'Broken' };
    await call('POST', `/projects/${p.id}/bugs`, { ...fields, title: 'Quantity has no upper limit' });
    await call('POST', `/projects/${p.id}/bugs`, { ...fields, title: 'Export ignores the date filter', surface: 'web' });
    const get = (q: string) => srv.app.inject({ url: `/api/v1/projects/${p.id}/reports/bugs.html${q}`, headers: H });

    const web = await get('?surface=web');
    expect(web.statusCode).toBe(200);
    expect(web.headers['content-disposition']).toMatch(/Farm-Web-bug-report-\d{4}-\d{2}-\d{2}\.html/);
    expect(web.body).toContain('Export ignores the date filter');
    expect(web.body).not.toContain('Quantity has no upper limit');
    expect(web.body).toContain('Web bug report');
    expect(web.body).toContain('https://admin.farm.example.com');

    const app = await get('?surface=app');
    expect(app.body).toContain('Quantity has no upper limit');
    expect(app.body).not.toContain('Export ignores the date filter');

    const both = await get('');
    expect(both.body).toContain('Quantity has no upper limit');
    expect(both.body).toContain('Export ignores the date filter');
    expect((await get('?surface=ios')).statusCode).toBe(400);
  });
});
