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
