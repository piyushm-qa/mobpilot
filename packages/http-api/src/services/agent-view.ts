import { chmod, copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { GUIDES_DIR, MOBPILOT_GUIDE, QA_PLAYBOOK } from '@mobpilot/ai-orchestrator';
import { wrapUntrusted, type ProjectDoc } from '@mobpilot/shared';
import type { Store } from '@mobpilot/store';
import { HttpError } from '../util';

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

/** After a hand-over: the file the session's whole conversation is in, for the agent that took it over to search. */
export const CONVERSATION_FILE = 'conversation.txt';
export const conversationFile = (store: Store, projectId: string, sessionId: string): string =>
  join(store.handoverDir(projectId, sessionId), CONVERSATION_FILE);

/** Where a document appears in the agent view (pure; no I/O). */
export function agentViewPaths(store: Store, doc: ProjectDoc): AgentViewDoc {
  const dir = agentViewDir(store, doc.projectId);
  if (NATIVE.has(extname(doc.path).toLowerCase())) return { path: join(dir, `${doc.id}${extname(doc.path).toLowerCase()}`) };
  const text = join(dir, `${doc.id}.txt`);
  return { path: text, textPath: text };
}

/** The documents as an agent's brief lists them: at their read-only copies, never at the originals. */
export function agentDocs(store: Store, docs: ProjectDoc[]): ProjectDoc[] {
  return docs.map((d) => ({ ...d, textPath: undefined, ...agentViewPaths(store, d) }));
}

async function sourceText(doc: ProjectDoc): Promise<string | undefined> {
  if (doc.textPath) return readFile(doc.textPath, 'utf8').catch(() => undefined);
  if (TEXT.has(extname(doc.path).toLowerCase())) return readFile(doc.path, 'utf8').catch(() => undefined);
  return undefined;
}

/** Writes `data` as a read-only file, replacing an older copy only when the content changed. */
export async function writeReadOnly(path: string, data: Buffer): Promise<void> {
  const old = await readFile(path).catch(() => undefined);
  if (old?.equals(data)) return;
  if (old) await rm(path, { force: true });
  await writeFile(path, data);
  await chmod(path, 0o444);
}

// ─── read_file: what a Codex agent may open ─────────────────────────────────

/** What read_file hands a Codex agent for one path (twin of the MCP server's `Readable`). */
export type Readable =
  | { kind: 'guide'; name: string; text: string }
  | { kind: 'conversation'; name: string; text: string }
  | { kind: 'text'; name: string; docKind: string; text: string }
  | { kind: 'pdf'; name: string; docKind: string; file: string }
  | { kind: 'image'; name: string; docKind: string; file: string; mime?: string };

const IMAGE_MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };

/**
 * The path an agent asked for, trimmed; undefined when it can't name an allowed file: a network or device path
 * (`\\server\x`, `\\?\C:\x`, `//x`), a step up (`..`), a stream or a URL (`file.pdf:x`, `http://…`), or nothing.
 */
export function cleanAgentPath(p: string): string | undefined {
  const s = p.trim().replace(/^(["'])(.*)\1$/, '$2');
  if (!s || s.includes('\0') || /^[\\/]{2}/.test(s)) return undefined;
  if (/(^|[\\/])\.\.([\\/]|$)/.test(s)) return undefined;
  if (s.replace(/^[A-Za-z]:(?=[\\/])/, '').includes(':')) return undefined;
  return s;
}

const samePath = (a: string, b: string): boolean =>
  (process.platform === 'win32' ? resolve(a).toLowerCase() === resolve(b).toLowerCase() : resolve(a) === resolve(b));

/**
 * What read_file may open: the MobPilot guides in the agents' folder, this project's documents, by the path
 * get_context lists (the read-only copy), by the original's path (the copy is read instead) or by name, and after a
 * hand-over the asking session's own conversation file. Nothing else: other sessions' conversations, other projects'
 * documents, the originals themselves and every other file stay out of reach (403).
 */
export async function readableFor(store: Store, projectId: string, agentDir: string, requested: string, sessionId?: string): Promise<Readable> {
  const docs = await store.docs.list(projectId);
  const asked = cleanAgentPath(requested);
  const full = asked ? resolve(agentDir, asked) : undefined;
  if (full) {
    for (const name of [MOBPILOT_GUIDE, QA_PLAYBOOK]) {
      const guide = join(agentDir, GUIDES_DIR, name);
      if (!samePath(full, guide)) continue;
      const text = await readFile(guide, 'utf8').catch(() => undefined);
      if (text !== undefined) return { kind: 'guide', name: `${GUIDES_DIR}/${name}`, text };
    }
    const own = sessionId ? conversationFile(store, projectId, sessionId) : undefined;
    if (own && samePath(full, own)) {
      const text = await readFile(own, 'utf8').catch(() => undefined);
      if (text !== undefined) return { kind: 'conversation', name: CONVERSATION_FILE, text };
    }
  }
  const doc = asked && full ? docs.find((d) => d.name.toLowerCase() === asked.toLowerCase()
    || [agentViewPaths(store, d).path, d.path, d.textPath].some((p) => !!p && samePath(full, p))) : undefined;
  if (!doc) {
    const list = docs.map((d) => `${d.name} (${agentViewPaths(store, d).path})`).join('; ') || 'none uploaded yet';
    throw new HttpError(403, `read_file opens only the MobPilot guides (${GUIDES_DIR}/${MOBPILOT_GUIDE}, ${GUIDES_DIR}/${QA_PLAYBOOK}), this project's documents (${list}) and, after a hand-over, this session's conversation file at the path its summary gives.`);
  }
  const view = agentViewPaths(store, doc);
  if (view.textPath) {
    const text = await sourceText(doc);
    return { kind: 'text', name: doc.name, docKind: doc.kind, text: text ?? `(No text could be extracted from "${doc.name}". Ask the user for a PDF or text version.)` };
  }
  // The read-only copy, brought up to date first.
  await syncAgentView(store, projectId);
  const ext = extname(view.path).toLowerCase();
  return ext === '.pdf'
    ? { kind: 'pdf', name: doc.name, docKind: doc.kind, file: view.path }
    : { kind: 'image', name: doc.name, docKind: doc.kind, file: view.path, mime: IMAGE_MIME[ext] ?? 'image/png' };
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
