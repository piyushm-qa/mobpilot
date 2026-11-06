import { chmod, copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { wrapUntrusted, type ProjectDoc } from '@mobpilot/shared';
import type { Store } from '@mobpilot/store';

/**
 * The agent never reads the original uploads. Each session gets this folder instead:
 *
 * - PDFs and images (which Claude reads natively) are plain read-only copies.
 * - Everything else is offered as extracted text wrapped in <untrusted>, so the
 *   agent's rules apply to it, and raw .md/.html/.json files that could carry
 *   instructions are never shown unwrapped.
 *
 * Copies are read-only, and they are copies: an agent that edits one cannot change
 * the user's documents. Evidence (artifacts) is not exposed here at all.
 */

const NATIVE = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.webp']);
const TEXT = new Set(['.md', '.markdown', '.txt', '.csv', '.json']);

export interface AgentViewDoc {
  /** File the agent should Read. */
  path: string;
  /** Same as `path` for text documents; kept for get_context compatibility. */
  textPath?: string;
}

export function agentViewDir(store: Store, projectId: string): string {
  return join(store.projectDir(projectId), 'agent-view');
}

/** Where a document appears in the agent view (pure; no I/O). */
export function agentViewPaths(store: Store, doc: ProjectDoc): AgentViewDoc {
  const dir = agentViewDir(store, doc.projectId);
  if (NATIVE.has(extname(doc.path).toLowerCase())) return { path: join(dir, `${doc.id}${extname(doc.path).toLowerCase()}`) };
  const text = join(dir, `${doc.id}.txt`);
  return { path: text, textPath: text };
}

async function sourceText(doc: ProjectDoc): Promise<string | undefined> {
  if (doc.textPath) return readFile(doc.textPath, 'utf8').catch(() => undefined);
  if (TEXT.has(extname(doc.path).toLowerCase())) return readFile(doc.path, 'utf8').catch(() => undefined);
  return undefined;
}

/** Writes `data` as a read-only file, replacing an older copy only when the content changed. */
async function writeReadOnly(path: string, data: Buffer): Promise<void> {
  const old = await readFile(path).catch(() => undefined);
  if (old?.equals(data)) return;
  if (old) await rm(path, { force: true });
  await writeFile(path, data);
  await chmod(path, 0o444);
}

/** Brings the agent view in line with the project's documents and returns its folder. */
export async function syncAgentView(store: Store, projectId: string): Promise<string> {
  const dir = agentViewDir(store, projectId);
  await mkdir(dir, { recursive: true });
  const docs = await store.docs.list(projectId);
  const keep = new Set<string>();
  for (const doc of docs) {
    const target = agentViewPaths(store, doc);
    if (target.textPath) {
      const text = await sourceText(doc);
      const body = text ?? `(No text could be extracted from "${doc.name}". Ask the user for a PDF or text version.)`;
      await writeReadOnly(target.path, Buffer.from(wrapUntrusted('document', body, { name: doc.name, kind: doc.kind }), 'utf8'));
    } else {
      const s = await stat(target.path).catch(() => undefined);
      const src = await stat(doc.path).catch(() => undefined);
      if (src && (!s || s.size !== src.size)) {
        await rm(target.path, { force: true });
        await copyFile(doc.path, target.path);
        await chmod(target.path, 0o444);
      }
    }
    keep.add(target.path);
  }
  for (const name of await readdir(dir)) {
    const p = join(dir, name);
    if (!keep.has(p)) await rm(p, { force: true, recursive: true });
  }
  return dir;
}
