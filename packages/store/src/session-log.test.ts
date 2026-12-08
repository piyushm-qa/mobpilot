import { mkdtemp, rm, readFile, readdir, writeFile, mkdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Store } from './store';

// A session log past V8's string limit (about 512 MB) cannot be read as one string:
// readFile(…, 'utf8') rejects with "Invalid string length". The switch below makes it
// reject that way for session logs, so the test runs without writing 512 MB to disk.
const tooBig = vi.hoisted(() => ({ on: false }));
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>();
  const readFile = ((path: unknown, ...rest: unknown[]) =>
    tooBig.on && String(path).endsWith('.events.ndjson')
      ? Promise.reject(new RangeError('Invalid string length'))
      : (real.readFile as (...a: unknown[]) => Promise<unknown>)(path, ...rest)) as typeof real.readFile;
  return { ...real, readFile, default: { ...real, readFile } };
});

let dir: string;
let store: Store;
const input = {
  name: 'Shop', platform: 'android' as const, appPackage: 'com.shop', env: 'Dev' as const,
  module: 'LOGIN', description: '', agentInstructions: '',
};
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const JPEG = Buffer.from('ffd8ffe000104a464946', 'hex');

beforeEach(async () => {
  tooBig.on = false;
  dir = await mkdtemp(join(tmpdir(), 'mp-log-'));
  store = new Store(dir);
});
afterEach(async () => { tooBig.on = false; await rm(dir, { recursive: true, force: true }); });

async function session() {
  const p = await store.createProject(input);
  const s = await store.createSession({ projectId: p.id, title: 'Kickoff', mode: 'kickoff', status: 'running' });
  return { pid: p.id, sid: s.id, log: join(dir, 'projects', p.id, 'sessions', `${s.id}.events.ndjson`) };
}

describe('session log', () => {
  it('opens a log too large to read as one string', async () => {
    const { pid, sid } = await session();
    await store.appendEvent(pid, sid, { kind: 'user', text: 'Start' });
    await store.appendEvent(pid, sid, { kind: 'text', text: 'On it' });
    tooBig.on = true;
    const fresh = new Store(dir); // after an app restart nothing is cached
    expect((await fresh.readEvents(pid, sid)).map((e) => [e.seq, e.kind])).toEqual([[0, 'user'], [1, 'text']]);
    expect((await fresh.appendEvent(pid, sid, { kind: 'user', text: 'Continue' })).seq).toBe(2);
  });

  it('keeps screenshots out of the log and saves them as files', async () => {
    const { pid, sid, log } = await session();
    await store.appendEvent(pid, sid, { kind: 'tool_use', toolUseId: 'tu_1', toolName: 'mcp__mobpilot__screenshot', input: {} });
    const stored = await store.appendEvent(pid, sid, {
      kind: 'tool_result', toolUseId: 'tu_1', isError: false, text: 'Screen',
      images: [{ data: PNG.toString('base64'), mimeType: 'image/png' }, { data: JPEG.toString('base64'), mimeType: 'image/jpeg' }],
    });
    expect(stored).toMatchObject({ seq: 1, images: [{ mimeType: 'image/png', file: '1-0.png' }, { mimeType: 'image/jpeg', file: '1-1.jpg' }] });
    expect(await readFile(log, 'utf8')).not.toContain(PNG.toString('base64'));
    expect(await readFile(store.sessionImagePath(pid, sid, '1-0.png'))).toEqual(PNG);
    expect(await readFile(store.sessionImagePath(pid, sid, '1-1.jpg'))).toEqual(JPEG);
    const [, result] = await store.readEvents(pid, sid);
    expect(result).toMatchObject({ kind: 'tool_result', images: [{ file: '1-0.png' }, { file: '1-1.jpg' }] });
  });

  it('drops images it cannot serve safely, such as SVG', async () => {
    const { pid, sid } = await session();
    const stored = await store.appendEvent(pid, sid, {
      kind: 'tool_result', toolUseId: 'tu_1', isError: false, text: 'x',
      images: [{ data: Buffer.from('<svg onload="alert(1)"/>').toString('base64'), mimeType: 'image/svg+xml' }],
    });
    expect(stored).not.toHaveProperty('images');
    await expect(readdir(join(dir, 'projects', pid, 'sessions', `${sid}.images`))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('moves screenshots out of an older log the first time it opens', async () => {
    const { pid, sid, log } = await session();
    const ts = '2026-12-07T07:46:33.551Z';
    const lines = [
      { kind: 'tool_use', toolUseId: 'tu_1', toolName: 'mcp__mobpilot__screenshot', input: {}, seq: 0, ts },
      { kind: 'tool_result', toolUseId: 'tu_1', isError: false, text: 'Screen', images: [{ data: PNG.toString('base64'), mimeType: 'image/png' }], seq: 1, ts },
      { kind: 'text', text: 'Café · 5-hour limit', seq: 2, ts },
    ];
    await mkdir(join(dir, 'projects', pid, 'sessions'), { recursive: true });
    await writeFile(log, lines.map((l) => `${JSON.stringify(l)}\n`).join(''), 'utf8');

    const events = await store.readEvents(pid, sid);
    expect(events.map((e) => e.seq)).toEqual([0, 1, 2]);
    expect(events[1]).toMatchObject({ images: [{ mimeType: 'image/png', file: '1-0.png' }] });
    expect(events[2]).toMatchObject({ text: 'Café · 5-hour limit' });
    const raw = await readFile(log, 'utf8');
    expect(raw).not.toContain(PNG.toString('base64'));
    expect(raw.trim().split('\n')).toHaveLength(3);
    expect(await readFile(store.sessionImagePath(pid, sid, '1-0.png'))).toEqual(PNG);
    expect((await store.appendEvent(pid, sid, { kind: 'user', text: 'Continue' })).seq).toBe(3);
  });

  it('removes the screenshots with the session', async () => {
    const { pid, sid } = await session();
    await store.appendEvent(pid, sid, { kind: 'tool_result', toolUseId: 'tu_1', isError: false, text: '', images: [{ data: PNG.toString('base64'), mimeType: 'image/png' }] });
    const images = join(dir, 'projects', pid, 'sessions', `${sid}.images`);
    expect((await stat(images)).isDirectory()).toBe(true);
    await store.deleteSession(pid, sid);
    await expect(stat(images)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('only resolves screenshot names it wrote itself', async () => {
    const { pid, sid } = await session();
    for (const bad of ['../project.json', '..\\project.json', '1-0.svg', '1-0.html', 'x.png', '1-0.png/..', '']) {
      expect(() => store.sessionImagePath(pid, sid, bad), bad).toThrow(/invalid/);
    }
    expect(() => store.sessionImagePath('../x', sid, '1-0.png')).toThrow(/invalid/);
    expect(store.sessionImagePath(pid, sid, '12-0.webp')).toBe(join(dir, 'projects', pid, 'sessions', `${sid}.images`, '12-0.webp'));
  });
});
