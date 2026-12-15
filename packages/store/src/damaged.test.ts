import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Project } from '@mobpilot/shared';
import { Store } from './store';

/** What a PC that loses power while a file is being saved leaves behind: the right size, all empty bytes. */
const EMPTY = Buffer.alloc(246);

let dir: string;
let store: Store;
let damaged: string[];
let project: Project;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mp-damaged-'));
  damaged = [];
  store = new Store(dir, (path) => damaged.push(path));
  project = await store.createProject({
    name: 'Shop', platform: 'android', appPackage: 'com.shop', env: 'Dev', module: 'LOGIN', description: '', agentInstructions: '',
  });
});
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

const shot = () => store.saveArtifact(project.id, 'screenshot', Buffer.from('png'), { ext: 'png', mime: 'image/png' });
const record = (id: string): string => join(store.projectDir(project.id), 'artifacts', `${id}.json`);

describe('a saved file damaged by a power cut', () => {
  it('should leave only the damaged record out of the list', async () => {
    const good = await shot();
    const bad = await shot();
    const fresh = new Store(dir, (path) => damaged.push(path)); // after the restart nothing is cached
    await writeFile(record(bad.id), EMPTY);

    expect((await fresh.artifacts.list(project.id)).map((a) => a.id)).toEqual([good.id]);
  });

  it('should name the damaged file once, however often the list is read', async () => {
    const bad = await shot();
    const fresh = new Store(dir, (path) => damaged.push(path));
    await writeFile(record(bad.id), EMPTY);

    await fresh.artifacts.list(project.id);
    await fresh.artifacts.list(project.id);
    await fresh.artifacts.find(project.id, bad.id);

    expect(damaged).toEqual([record(bad.id)]);
  });

  it('should treat the damaged record as not there when it is asked for', async () => {
    const bad = await shot();
    await writeFile(record(bad.id), EMPTY);

    expect(await store.artifacts.find(project.id, bad.id)).toBeUndefined();
    await expect(store.artifacts.get(project.id, bad.id)).rejects.toThrow('not found');
  });

  it('should never write over a damaged record by changing it', async () => {
    const bad = await shot();
    await writeFile(record(bad.id), EMPTY);

    await expect(store.artifacts.update(project.id, bad.id, (a) => ({ ...a, label: 'x' }))).rejects.toThrow('not found');
    expect(await readFile(record(bad.id))).toEqual(EMPTY);
  });

  it('should still list the other projects when one is damaged', async () => {
    await mkdir(store.projectDir('prj_bad'), { recursive: true });
    await writeFile(join(store.projectDir('prj_bad'), 'project.json'), EMPTY);

    expect((await store.listProjects()).map((p) => p.id)).toEqual([project.id]);
  });

  it('should start with the default settings, and keep a copy of the damaged ones', async () => {
    await writeFile(join(dir, 'settings.json'), '{ "androidHome": "C:/sdk",');

    expect(await store.readSettings()).toBeUndefined();
    expect(await readFile(join(dir, 'settings.damaged.json'), 'utf8')).toContain('C:/sdk');
  });

  it('should still report a file it cannot open', async () => {
    await mkdir(record('art_folder'), { recursive: true });
    await expect(store.artifacts.find(project.id, 'art_folder')).rejects.toThrow();
  });
});

describe('a session log damaged by a power cut', () => {
  it('should keep the event written after the empty bytes, and go on numbering after it', async () => {
    const s = await store.createSession({ projectId: project.id, title: 't', mode: 'chat', status: 'running' });
    const log = join(store.projectDir(project.id), 'sessions', `${s.id}.events.ndjson`);
    const line = (seq: number, text: string): string => `${JSON.stringify({ kind: 'user', text, seq, ts: '2026-12-11T09:00:00.000Z' })}\n`;
    await writeFile(log, Buffer.concat([Buffer.from(line(0, 'before')), EMPTY, Buffer.from(line(1, 'after'))]));

    expect((await store.readEvents(project.id, s.id)).map((e) => e.seq)).toEqual([0, 1]);
    expect((await store.appendEvent(project.id, s.id, { kind: 'user', text: 'next' })).seq).toBe(2);
  });

  it('should never give a number twice when an event was lost', async () => {
    const s = await store.createSession({ projectId: project.id, title: 't', mode: 'chat', status: 'running' });
    const log = join(store.projectDir(project.id), 'sessions', `${s.id}.events.ndjson`);
    await writeFile(log, '{"kind":"user","te\n{"kind":"user","text":"b","seq":1,"ts":"2026-12-11T09:00:00.000Z"}\n');

    expect((await store.appendEvent(project.id, s.id, { kind: 'user', text: 'next' })).seq).toBe(2);
  });
});
