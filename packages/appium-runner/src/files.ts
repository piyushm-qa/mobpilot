import { mkdir, writeFile, rm } from 'node:fs/promises';
import { dirname, isAbsolute, join, normalize, sep } from 'node:path';

export class UnsafeFilePathError extends Error {
  constructor(p: string) {
    super(`unsafe script file path: ${p}`);
    this.name = 'InvalidSegmentError';
  }
}

/** Validates a project-relative path from a script file map. */
export function safeRelative(p: string): string {
  const n = normalize(p.replace(/\\/g, '/'));
  if (!n || isAbsolute(n) || n.startsWith('..') || n.split(/[\\/]/).includes('..') || n.includes(':')) {
    throw new UnsafeFilePathError(p);
  }
  return n.split('/').join(sep);
}

/** Writes a file map under `dir`, replacing anything there before. */
export async function materialize(dir: string, files: Record<string, string>, clean = true): Promise<void> {
  if (clean) await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  for (const [rel, content] of Object.entries(files)) {
    const target = join(dir, safeRelative(rel));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content, 'utf8');
  }
}
