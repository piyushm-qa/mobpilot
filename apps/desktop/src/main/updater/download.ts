import { createHash, type Hash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat, statfs } from 'node:fs/promises';
import { dirname } from 'node:path';
import { once } from 'node:events';
import { pipeline } from 'node:stream/promises';

export type DownloadProblem = 'disk_full' | 'network' | 'busy' | 'server' | 'corrupt';

export class DownloadError extends Error {
  constructor(readonly code: DownloadProblem, message: string) {
    super(message);
  }
}

export interface DownloadOptions {
  url: string;
  /** Where the finished file goes; it is written as `<dest>.part` until its SHA-512 matches. */
  dest: string;
  size: number;
  sha512: string;
  fetch?: typeof fetch;
  signal?: AbortSignal;
  onProgress?: (received: number) => void;
  /** Free bytes on the disk holding `dir`; null when unknown. */
  freeBytes?: (dir: string) => Promise<number | null>;
  /** The download stops when no data arrives for this long (default 60 s); the next try carries on. */
  idleMs?: number;
  /**
   * Resume only while the server still has the same file (If-Range on its ETag, the start of the
   * SHA-512). Off for Blob files, whose address never names another file; the SHA-512 check stays.
   */
  ifRange?: boolean;
}

/** Room kept free beyond the file, so the download never fills the disk. */
export const FREE_MARGIN = 200 * 1024 * 1024;

async function sizeOf(path: string): Promise<number | null> {
  try { return (await stat(path)).size; } catch { return null; }
}

async function defaultFreeBytes(dir: string): Promise<number | null> {
  try {
    const s = await statfs(dir);
    return Number(s.bavail) * Number(s.bsize);
  } catch {
    return null;
  }
}

async function hashInto(path: string, hash: Hash): Promise<void> {
  await pipeline(createReadStream(path), async function* (source: AsyncIterable<Buffer>) {
    for await (const chunk of source) hash.update(chunk);
  });
}

export async function fileSha512(path: string): Promise<string> {
  const hash = createHash('sha512');
  await hashInto(path, hash);
  return hash.digest('hex');
}

/**
 * Downloads a release, carrying on from an earlier part when the server still has the same file
 * (Range with If-Range on the server's ETag, the start of the SHA-512). The file gets its final name
 * only when its size and SHA-512 match the signed manifest.
 */
export async function download(o: DownloadOptions): Promise<void> {
  const dir = dirname(o.dest);
  await mkdir(dir, { recursive: true });
  if ((await sizeOf(o.dest)) === o.size && (await fileSha512(o.dest)) === o.sha512) return;
  await rm(o.dest, { force: true });

  const part = `${o.dest}.part`;
  let have = (await sizeOf(part)) ?? 0;
  if (have > o.size) { await rm(part, { force: true }); have = 0; }
  const free = await (o.freeBytes ?? defaultFreeBytes)(dir);
  if (free !== null && free < o.size - have + FREE_MARGIN) {
    const needMb = Math.ceil((o.size - have + FREE_MARGIN) / 1024 / 1024);
    throw new DownloadError('disk_full', `Not enough free disk space for the update: it needs about ${needMb} MB.`);
  }

  let hash = createHash('sha512');
  if (have > 0) await hashInto(part, hash);
  if (have < o.size) {
    const headers: Record<string, string> = {};
    if (have > 0) {
      headers['Range'] = `bytes=${have}-`;
      if (o.ifRange !== false) headers['If-Range'] = `"${o.sha512.slice(0, 64)}"`;
    }
    const idle = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const touch = () => { clearTimeout(timer); timer = setTimeout(() => idle.abort(), o.idleMs ?? 60_000); };
    const signal = o.signal ? AbortSignal.any([idle.signal, o.signal]) : idle.signal;
    try {
      touch();
      let res: Response;
      try {
        res = await (o.fetch ?? fetch)(o.url, { headers, signal, redirect: 'error' });
      } catch {
        throw new DownloadError('network', "Couldn't reach the MobPilot server to download the update.");
      }
      if (res.status === 206 && have > 0) {
        const range = res.headers.get('content-range') ?? '';
        if (!range.startsWith(`bytes ${have}-`)) throw new DownloadError('server', 'The server sent the wrong part of the update.');
      } else if (res.status === 200) {
        // The server sent the whole file (a new file, or no resume): start again.
        if (have > 0) { hash = createHash('sha512'); have = 0; }
      } else if (res.status === 503 || res.status === 429) {
        throw new DownloadError('busy', 'Many people are downloading the update right now. MobPilot tries again soon.');
      } else {
        throw new DownloadError('server', `The server refused the download (${res.status}).`);
      }
      if (!res.body) throw new DownloadError('server', 'The server sent an empty download.');
      const out = createWriteStream(part, { flags: have > 0 ? 'a' : 'w' });
      const reader = res.body.getReader();
      let received = have;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
          touch();
          received += chunk.length;
          if (received > o.size) throw new DownloadError('corrupt', 'The download is larger than the signed release. MobPilot deleted it.');
          hash.update(chunk);
          if (!out.write(chunk)) await once(out, 'drain');
          o.onProgress?.(received);
        }
      } catch (e) {
        void reader.cancel().catch(() => undefined);
        if (e instanceof DownloadError) {
          const closed = once(out, 'close');
          out.destroy();
          await closed;
          await rm(part, { force: true });
          throw e;
        }
        throw new DownloadError('network', 'The download stopped. It carries on at the next check.');
      } finally {
        if (!out.destroyed) { out.end(); await once(out, 'close'); }
      }
      if (received < o.size) throw new DownloadError('network', 'The download stopped before the end. It carries on at the next check.');
    } finally {
      clearTimeout(timer);
    }
  }
  if (hash.digest('hex') !== o.sha512) {
    await rm(part, { force: true });
    throw new DownloadError('corrupt', "The downloaded update doesn't match its signature. MobPilot deleted it.");
  }
  await rename(part, o.dest);
}
