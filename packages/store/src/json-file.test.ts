import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readJson, renameWithRetry, writeJson } from './json-file';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'mp-json-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

const errno = (code: string): NodeJS.ErrnoException => Object.assign(new Error(code), { code });

describe('writeJson', () => {
  it('survives many overlapping writes to the same file and leaves no temp files', async () => {
    const path = join(dir, 'session.json');
    await Promise.all(Array.from({ length: 50 }, (_, i) => writeJson(path, { i })));
    const value = await readJson<{ i: number }>(path);
    expect(value?.i).toBeGreaterThanOrEqual(0);
    expect(value?.i).toBeLessThan(50);
    expect((await readdir(dir)).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });
});

describe('renameWithRetry', () => {
  it('retries transient Windows lock errors, then succeeds', async () => {
    let calls = 0;
    await renameWithRetry('a', 'b', async () => { calls++; if (calls < 3) throw errno('EPERM'); });
    expect(calls).toBe(3);
  });

  it('does not retry other errors', async () => {
    let calls = 0;
    await expect(renameWithRetry('a', 'b', async () => { calls++; throw errno('ENOENT'); })).rejects.toThrow('ENOENT');
    expect(calls).toBe(1);
  });

  it('gives up after a bounded number of attempts', async () => {
    let calls = 0;
    await expect(renameWithRetry('a', 'b', async () => { calls++; throw errno('EBUSY'); })).rejects.toThrow('EBUSY');
    expect(calls).toBe(12);
  });
});
