import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { SavedSession, SessionStore } from './cloud-session';

/** The keychain encryption the store needs (Electron's safeStorage, asynchronous calls). */
export interface StoreCodec {
  encrypt(text: string): Promise<Buffer>;
  decrypt(data: Buffer): Promise<string>;
}

const isSaved = (v: unknown): v is SavedSession => {
  const s = v as Partial<SavedSession> | null;
  return !!s && s.v === 1 && typeof s.refreshToken === 'string' && typeof s.permit === 'string'
    && typeof s.receivedAt === 'number' && typeof s.highWater === 'number' && (s.lastOkAt === undefined || typeof s.lastOkAt === 'number');
};

/**
 * The sign-in, saved in `<userData>/account/session.json`, encrypted with the system keychain (Windows: DPAPI,
 * Linux: the keyring). Without a codec (Linux with no keyring) it lives in memory only, and the person signs in
 * again after each restart: it is never written in plain text.
 */
export function sessionStore(file: string, codec: StoreCodec | null): SessionStore {
  if (!codec) {
    let kept: SavedSession | null = null;
    return {
      persistent: false,
      load: async () => kept,
      save: async (s) => { kept = s; },
      clear: async () => { kept = null; },
    };
  }
  return {
    persistent: true,
    async load() {
      let raw: string;
      try {
        raw = await readFile(file, 'utf8');
      } catch {
        return null;
      }
      try {
        const box = JSON.parse(raw) as { v?: unknown; data?: unknown };
        if (box.v !== 1 || typeof box.data !== 'string') return null;
        const session = JSON.parse(await codec.decrypt(Buffer.from(box.data, 'base64'))) as unknown;
        return isSaved(session) ? session : null;
      } catch {
        // Damaged, or encrypted by another Windows user or keyring: as good as signed out.
        return null;
      }
    },
    async save(s) {
      const data = (await codec.encrypt(JSON.stringify(s))).toString('base64');
      await mkdir(dirname(file), { recursive: true });
      // Written whole, then renamed: a crash mid-write never leaves half a file.
      const tmp = `${file}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify({ v: 1, data }), { mode: 0o600 });
      await rename(tmp, file);
    },
    async clear() {
      await rm(file, { force: true });
    },
  };
}
