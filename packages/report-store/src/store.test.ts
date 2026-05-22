import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RunResult } from '@mobpilot/shared';
import { ReportStore } from './store';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mobpilot-runs-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function result(name: string, status: 'passed' | 'failed'): RunResult {
  return {
    name, status,
    startedAt: '2026-05-22T10:00:00.000Z',
    durationMs: 100,
    steps: [{ action: 'delay', status: 'passed', durationMs: 1 }],
  };
}

describe('ReportStore', () => {
  it('save() writes a record and returns it with an id and savedAt', async () => {
    const store = new ReportStore(root);
    const record = await store.save('dsl', 'EMU1', result('a', 'passed'));
    expect(record.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(record.kind).toBe('dsl');
    expect(record.deviceId).toBe('EMU1');
    expect(typeof record.savedAt).toBe('string');
    const fromDisk = await store.get(record.id);
    expect(fromDisk?.result.name).toBe('a');
  });

  it('list() returns summaries newest-first', async () => {
    const store = new ReportStore(root);
    const first = await store.save('dsl', 'EMU1', result('first', 'passed'));
    await new Promise((r) => setTimeout(r, 5));
    const second = await store.save('project-test', 'EMU2', result('second', 'failed'));
    const list = await store.list();
    expect(list.map((s) => s.id)).toEqual([second.id, first.id]);
    expect(list[0]).toMatchObject({ name: 'second', status: 'failed', deviceId: 'EMU2' });
  });

  it('get() returns the full record, or null for a missing or unsafe id', async () => {
    const store = new ReportStore(root);
    const saved = await store.save('dsl', 'EMU1', result('x', 'passed'));
    const got = await store.get(saved.id);
    expect(got?.result.name).toBe('x');
    expect(await store.get('does-not-exist')).toBeNull();
    expect(await store.get('../etc/passwd')).toBeNull();
  });

  it('list() returns [] when the root does not exist', async () => {
    const store = new ReportStore(join(root, 'missing'));
    expect(await store.list()).toEqual([]);
  });
});
