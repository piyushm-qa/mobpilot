import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebhookStore, type WebhookRegistration } from './store';

let dir: string;
let path: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mobpilot-webhooks-'));
  path = join(dir, 'webhooks.json');
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('WebhookStore', () => {
  it('register() returns the persisted record, list() reads them back', async () => {
    const store = new WebhookStore(path);
    const reg = await store.register('https://example.test/hook', { 'x-auth': 'tok' });
    expect(reg.id).toMatch(/[0-9a-f-]+/);
    expect(reg.url).toBe('https://example.test/hook');
    expect(reg.headers?.['x-auth']).toBe('tok');
    const list = await store.list();
    expect(list).toHaveLength(1);
    expect(list[0]!.id).toBe(reg.id);
  });

  it('list() returns [] when the file does not exist', async () => {
    const store = new WebhookStore(path);
    expect(await store.list()).toEqual([]);
  });

  it('remove() deletes by id and returns whether anything was removed', async () => {
    const store = new WebhookStore(path);
    const a = await store.register('https://a.test');
    await store.register('https://b.test');
    expect(await store.remove(a.id)).toBe(true);
    expect(await store.remove('not-an-id')).toBe(false);
    const remaining = await store.list();
    expect(remaining).toHaveLength(1);
    expect(remaining[0]!.url).toBe('https://b.test');
  });

  it('rejects a non-uuid id from remove() (path safety)', async () => {
    const store = new WebhookStore(path);
    expect(await store.remove('../etc/passwd')).toBe(false);
  });
});
