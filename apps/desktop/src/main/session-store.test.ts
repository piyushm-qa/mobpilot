import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SavedSession } from './cloud-session';
import { sessionStore, type StoreCodec } from './session-store';

/** Stands in for the keychain: reversible, and the text is not readable in the file. */
const codec: StoreCodec = {
  encrypt: async (t) => Buffer.from(Buffer.from(t, 'utf8').map((b) => b ^ 0x5a)),
  decrypt: async (d) => Buffer.from(d.map((b) => b ^ 0x5a)).toString('utf8'),
};

const SESSION: SavedSession = { v: 1, refreshToken: 'refresh-token-secret-value', permit: 'body.sig', receivedAt: 1, highWater: 2, lastOkAt: 1 };

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'mp-session-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

describe('sessionStore', () => {
  it('saves the session encrypted, and reads it back', async () => {
    const file = join(dir, 'account', 'session.json');
    const store = sessionStore(file, codec);
    expect(store.persistent).toBe(true);
    expect(await store.load()).toBeNull();
    await store.save(SESSION);
    expect(await readFile(file, 'utf8')).not.toContain('refresh-token-secret-value');
    expect(await sessionStore(file, codec).load()).toEqual(SESSION);
    await store.clear();
    expect(await store.load()).toBeNull();
  });

  it('treats a damaged file, or one it cannot decrypt, as signed out', async () => {
    const file = join(dir, 'session.json');
    await writeFile(file, '{not json');
    expect(await sessionStore(file, codec).load()).toBeNull();
    await writeFile(file, JSON.stringify({ v: 1, data: Buffer.from('nonsense').toString('base64') }));
    expect(await sessionStore(file, codec).load()).toBeNull();
    const other: StoreCodec = { ...codec, decrypt: async () => { throw new Error('another user'); } };
    await sessionStore(file, codec).save(SESSION);
    expect(await sessionStore(file, other).load()).toBeNull();
  });

  it('keeps the session in memory only, never in a file, without a keychain', async () => {
    const file = join(dir, 'session.json');
    const store = sessionStore(file, null);
    expect(store.persistent).toBe(false);
    await store.save(SESSION);
    expect(await store.load()).toEqual(SESSION);
    await expect(readFile(file)).rejects.toThrow();
    expect(await sessionStore(file, null).load()).toBeNull();
  });
});
