import { randomBytes } from 'node:crypto';
import { mkdir, open, readFile, rename, readdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/** Windows reports these while another handle briefly holds the target (a concurrent rename, a reader, antivirus). */
const TRANSIENT_RENAME_ERRORS = new Set(['EPERM', 'EACCES', 'EBUSY']);
const RENAME_ATTEMPTS = 12; // ~2 s in total with the backoff below

/** Renames, retrying briefly on transient Windows lock errors. */
export async function renameWithRetry(
  from: string,
  to: string,
  doRename: (a: string, b: string) => Promise<void> = rename,
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await doRename(from, to);
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code ?? '';
      if (!TRANSIENT_RENAME_ERRORS.has(code) || attempt >= RENAME_ATTEMPTS) throw e;
      await new Promise((r) => setTimeout(r, Math.min(5 * 2 ** attempt, 400)));
    }
  }
}

/**
 * Atomic JSON write: temp file + rename, so a crash never leaves a half file. The text is on the disk before the
 * rename: without that, a power cut leaves the file in place with the right size and only empty bytes in it.
 */
export async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  // Unique per write: two writes in the same millisecond must not share a temp file.
  const tmp = `${path}.${process.pid}.${Date.now()}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    const fh = await open(tmp, 'w');
    try {
      await fh.writeFile(JSON.stringify(value, null, 2), 'utf8');
      await fh.sync();
    } finally {
      await fh.close();
    }
    await renameWithRetry(tmp, path);
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw e;
  }
}

/** A missing file is undefined. So is a damaged one (not JSON), after telling `onDamaged`: one bad file must not stop the rest. */
export async function readJson<T>(path: string, onDamaged?: (path: string) => void): Promise<T | undefined> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw e;
  }
  return parseJson<T>(text, () => onDamaged?.(path));
}

/** The value in a JSON text, or undefined (after telling `onDamaged`) when it is not JSON. */
export function parseJson<T>(text: string, onDamaged: () => void): T | undefined {
  try {
    return JSON.parse(text) as T;
  } catch {
    onDamaged();
    return undefined;
  }
}

/** Files read at once. One at a time took seconds for a project's thousands of test cases. */
const READ_AT_ONCE = 16;

/** The *.json files of a directory (non-recursive), by name; missing dir → []. */
export async function jsonFiles(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).filter((n) => n.endsWith('.json'));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw e;
  }
}

/** Runs `fn` over the list, a few at a time, keeping the order. */
export async function mapLimited<A, B>(list: A[], fn: (a: A) => Promise<B>, limit = READ_AT_ONCE): Promise<B[]> {
  const out = new Array<B>(list.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, async () => {
    while (next < list.length) { const i = next++; out[i] = await fn(list[i]!); }
  }));
  return out;
}

export async function removePath(path: string): Promise<void> {
  // Retries: on Windows a file still being written (a stopped agent's last event) fails the delete with ENOTEMPTY or EBUSY.
  await rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

/** Serialises async operations per key so read-modify-write cycles don't race. */
export class KeyedLock {
  private readonly tails = new Map<string, Promise<unknown>>();

  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.tails.get(key) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const tail = next.catch(() => undefined);
    this.tails.set(key, tail);
    void tail.then(() => { if (this.tails.get(key) === tail) this.tails.delete(key); });
    return next;
  }
}
