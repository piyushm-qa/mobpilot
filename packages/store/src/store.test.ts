import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Store } from './store';
import { safeSegment } from './ids';

let dir: string;
let store: Store;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mp-store-'));
  store = new Store(dir);
});
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

const input = {
  name: 'Shop', platform: 'android' as const, appPackage: 'com.shop', env: 'Dev' as const,
  module: 'LOGIN', description: '', agentInstructions: '',
};

describe('Store', () => {
  it('creates, lists, updates and deletes projects', async () => {
    const p = await store.createProject(input);
    expect((await store.listProjects()).map((x) => x.id)).toEqual([p.id]);
    const u = await store.updateProject(p.id, { name: 'Shop 2' });
    expect(u.name).toBe('Shop 2');
    expect(u.createdAt).toBe(p.createdAt);
    await store.deleteProject(p.id);
    expect(await store.listProjects()).toEqual([]);
  });

  it('appends and replays session events, skipping text deltas', async () => {
    const p = await store.createProject(input);
    const s = await store.createSession({ projectId: p.id, title: 't', mode: 'chat', status: 'running' });
    await store.appendEvent(p.id, s.id, { kind: 'text', text: 'hi' });
    await store.appendEvent(p.id, s.id, { kind: 'text_delta', text: 'h' });
    await store.appendEvent(p.id, s.id, { kind: 'user', text: 'yo' });
    const evs = await store.readEvents(p.id, s.id);
    expect(evs.map((e) => e.kind)).toEqual(['text', 'user']);
    expect(evs.map((e) => e.seq)).toEqual([0, 1]);
    // A fresh Store (app restart) continues numbering without collisions.
    const again = new Store(dir);
    expect((await again.appendEvent(p.id, s.id, { kind: 'user', text: 'again' })).seq).toBe(2);
  });

  it('bumps script versions on resave', async () => {
    const p = await store.createProject(input);
    const a = await store.saveScript({
      projectId: p.id, name: 'login', framework: 'appium-wdio',
      files: { 'specs/login.e2e.ts': 'x' }, entry: 'specs/login.e2e.ts', covers: [],
    });
    const b = await store.saveScript({ ...a, files: { 'specs/login.e2e.ts': 'y' } });
    expect(b.id).toBe(a.id);
    expect(b.version).toBe(2);
  });

  it('stores artifacts and docs on disk', async () => {
    const p = await store.createProject(input);
    const art = await store.saveArtifact(p.id, 'screenshot', Buffer.from('png'), { ext: 'png', mime: 'image/png' });
    expect(await readFile(store.artifactPath(art), 'utf8')).toBe('png');
    const doc = await store.addDoc(p.id, '../../SOW.docx', Buffer.from('d'), { mime: 'x', kind: 'sow', text: 'scope' });
    expect(doc.path.startsWith(store.docsDir(p.id))).toBe(true);
    expect(await readFile(doc.textPath!, 'utf8')).toBe('scope');
    await store.removeDoc(p.id, doc.id);
    expect(await store.docs.list(p.id)).toEqual([]);
  });

  it('flags flaky script versions', async () => {
    const p = await store.createProject(input);
    const base = {
      projectId: p.id, scriptId: 'scr_1', scriptName: 's', scriptVersion: 1, framework: 'playwright' as const,
      startedAt: new Date().toISOString(), tests: [], artifacts: [], output: '',
    };
    await store.runs.put({ ...base, id: 'run_a', status: 'passed' });
    expect(await store.markFlaky(p.id, 'scr_1', 1)).toBe(false);
    await store.runs.put({ ...base, id: 'run_b', status: 'failed' });
    expect(await store.markFlaky(p.id, 'scr_1', 1)).toBe(true);
    expect((await store.runs.get(p.id, 'run_a')).flaky).toBe(true);
  });

  it('rejects path traversal in ids', () => {
    expect(() => safeSegment('../etc')).toThrow();
    expect(() => safeSegment('a/b')).toThrow();
    expect(safeSegment('prj_abc-1')).toBe('prj_abc-1');
  });
});

describe('lists of many files', () => {
  const tc = (id: string, title: string, projectId: string) => ({
    id, projectId, code: id, module: 'GEN', title, type: 'Functional', priority: 'Low', preconditions: '', testData: '', steps: [], expected: '',
    status: 'pending', createdAt: '2026-12-11T00:00:00.000Z', updatedAt: '2026-12-11T00:00:00.000Z',
  }) as Parameters<Store['testCases']['put']>[0];
  const titles = async (pid: string) => (await store.testCases.list(pid)).map((x) => x.title).sort();

  it('should show every change made since the last list', async () => {
    const p = await store.createProject(input);
    await Promise.all(Array.from({ length: 40 }, (_, i) => store.testCases.put(tc(`tc_${i}`, `case ${i}`, p.id))));
    expect(await store.testCases.list(p.id)).toHaveLength(40);

    await store.testCases.update(p.id, 'tc_1', (x) => ({ ...x, title: 'changed' }));
    await store.testCases.remove(p.id, 'tc_2');
    await store.testCases.put(tc('tc_new', 'new', p.id));
    const now = await titles(p.id);
    expect(now).toHaveLength(40);
    expect(now).toEqual(expect.arrayContaining(['changed', 'new']));
    expect(now).not.toEqual(expect.arrayContaining(['case 1']));
    expect(now).not.toEqual(expect.arrayContaining(['case 2']));
  });

  it('should drop a file removed from the folder by hand', async () => {
    const p = await store.createProject(input);
    await store.testCases.put(tc('tc_1', 'one', p.id));
    await store.testCases.put(tc('tc_2', 'two', p.id));
    await store.testCases.list(p.id);
    await rm(join(store.projectDir(p.id), 'testcases', 'tc_1.json'));
    expect(await titles(p.id)).toEqual(['two']);
  });

  it('should give each caller its own objects: changing one never changes what the next list shows', async () => {
    const p = await store.createProject(input);
    await store.testCases.put(tc('tc_1', 'one', p.id));
    const [first] = await store.testCases.list(p.id);
    first!.title = 'changed by a caller';
    expect(await titles(p.id)).toEqual(['one']);
  });

  it('should never keep an old copy of a case written while the list was being read', async () => {
    const p = await store.createProject(input);
    await store.testCases.put(tc('tc_1', 'v0', p.id));
    for (let i = 1; i <= 25; i++) {
      await Promise.all([store.testCases.list(p.id), store.testCases.put(tc('tc_1', `v${i}`, p.id)), store.testCases.list(p.id)]);
      expect(await titles(p.id)).toEqual([`v${i}`]);
    }
  });
});
