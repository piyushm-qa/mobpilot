import type { FastifyInstance } from 'fastify';
import { createReadStream } from 'node:fs';
import { z } from 'zod';
import { DOC_EXTENSIONS, DOC_KIND_VALUES, LIMITS, MAX_PROJECT_URLS, projectUrls, projectWebTabs, type DocKind, type Project, type ProjectUrl } from '@mobpilot/shared';
import { closeLiveBrowser } from '@mobpilot/web-runner';
import type { ServerContext } from '../context';
import { forgetPortals } from '../services/web-portals';
import { HttpError, parse } from '../util';
import { checkDocxArchive, detectDocType, downloadHeaders, maxBase64Length, withTimeout } from '../security/uploads';

const ProjectBody = z.object({
  name: z.string().trim().min(1).max(LIMITS.projectName),
  platform: z.enum(['android', 'web']),
  appPackage: z.string().trim().regex(/^[A-Za-z][\w]*(\.[A-Za-z_][\w]*)+$/, 'must look like com.example.app').optional().or(z.literal('').transform(() => undefined)),
  appActivity: z.string().trim().max(200).optional().or(z.literal('').transform(() => undefined)),
  // Apple's rule: letters, digits, hyphens and periods.
  iosBundleId: z.string().trim().max(155).regex(/^[A-Za-z0-9][A-Za-z0-9-]*(\.[A-Za-z0-9-]+)+$/, 'must look like com.example.app').optional().or(z.literal('').transform(() => undefined)),
  startUrl: z.string().trim().url().optional().or(z.literal('').transform(() => undefined)),
  webUrls: z.array(z.object({
    kind: z.enum(['web', 'admin', 'other']),
    url: z.string().trim().url().refine((u) => /^https?:\/\//i.test(u), 'must start with http:// or https://'),
    label: z.string().trim().max(60).optional().or(z.literal('').transform(() => undefined)),
  })).max(MAX_PROJECT_URLS).optional(),
  env: z.enum(['Dev', 'UAT', 'Prod']).default('Dev'),
  module: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,12}$/, 'use 1–12 capital letters or digits').default('GEN'),
  description: z.string().max(LIMITS.projectDescription).default(''),
  agentInstructions: z.string().max(LIMITS.agentInstructions).default(''),
});

const DOC_KINDS = DOC_KIND_VALUES;
const MAX_DOC_BYTES = LIMITS.docBytes;

/** Text extraction for formats Claude's Read tool can't open directly. */
async function extractText(name: string, mime: string, data: Buffer): Promise<string | undefined> {
  const lower = name.toLowerCase();
  if (lower.endsWith('.docx') || mime.includes('wordprocessingml')) {
    checkDocxArchive(name, data);
    const mammoth = await import('mammoth');
    const r = await withTimeout(mammoth.extractRawText({ buffer: data }), 30_000, `Reading "${name}"`);
    return r.value;
  }
  if (lower.endsWith('.html') || lower.endsWith('.htm') || mime === 'text/html') {
    return data.toString('utf8').replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n');
  }
  if (lower.endsWith('.doc')) throw new HttpError(400, 'Legacy .doc files are not supported — save as .docx or PDF.');
  return undefined;
}

function guessKind(name: string): DocKind {
  const n = name.toLowerCase();
  if (/\bsow\b|statement.of.work/.test(n)) return 'sow';
  if (/prd|requirement|brd|frd/.test(n)) return 'prd';
  if (/release.?notes?|changelog|change.?log|what'?s.?new/.test(n)) return 'release-notes';
  if (/test.?plan|test.?case/.test(n)) return 'test-plan';
  if (/spec|design|api/.test(n)) return 'spec';
  return 'other';
}

/** Same URL twice (ignoring a trailing slash) keeps the first entry. */
function dedupeUrls(list: ProjectUrl[]): ProjectUrl[] {
  const seen = new Set<string>();
  return list.filter((u) => { const k = u.url.replace(/\/+$/, '').toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
}

/**
 * Keeps `startUrl` = the first of `webUrls`. A body with `webUrls` sets the list; an older client
 * (or the agent) that sends only `startUrl` replaces the first URL and keeps the others.
 */
function withUrls<T extends Partial<Project>>(body: T, raw: unknown, current?: Project): T {
  const sent = (raw ?? {}) as Record<string, unknown>;
  if ('webUrls' in sent && body.webUrls) {
    const webUrls = dedupeUrls(body.webUrls);
    return { ...body, webUrls, startUrl: webUrls[0]?.url };
  }
  if ('startUrl' in sent) {
    const list = current ? [...projectUrls(current)] : [];
    const platform = body.platform ?? current?.platform ?? 'android';
    if (body.startUrl) list.splice(0, list.length ? 1 : 0, { ...(list[0] ?? { kind: platform === 'web' ? 'web' : 'admin' }), url: body.startUrl });
    else list.splice(0, 1);
    return { ...body, webUrls: list, startUrl: list[0]?.url };
  }
  return body;
}

export function registerProjectRoutes(app: FastifyInstance, ctx: ServerContext): void {
  const { store } = ctx;

  app.get('/api/v1/projects', () => store.listProjects());
  app.get<{ Params: { id: string } }>('/api/v1/projects/:id', (req) => store.getProject(req.params.id));

  app.post('/api/v1/projects', async (req) => {
    const body = withUrls(parse(ProjectBody, req.body), req.body);
    if (body.platform === 'android' && !body.appPackage && !body.iosBundleId) {
      throw new HttpError(400, 'appPackage: enter the Android package, the iOS bundle ID, or both');
    }
    if (body.platform === 'web' && !body.startUrl) throw new HttpError(400, 'startUrl: required for web projects');
    return store.createProject(body);
  });

  app.put<{ Params: { id: string } }>('/api/v1/projects/:id', async (req) => {
    const current = await store.getProject(req.params.id);
    const patch = withUrls(parse(ProjectBody.partial(), req.body), req.body, current);
    if (current.platform === 'web' && ('webUrls' in patch || 'startUrl' in patch) && !patch.startUrl) {
      throw new HttpError(400, 'startUrl: a web project needs the URL of the site under test');
    }
    const sent = (req.body ?? {}) as Record<string, unknown>;
    if (current.platform === 'android' && ('appPackage' in sent || 'iosBundleId' in sent)) {
      const appPackage = 'appPackage' in sent ? patch.appPackage : current.appPackage;
      const iosBundleId = 'iosBundleId' in sent ? patch.iosBundleId : current.iosBundleId;
      if (!appPackage && !iosBundleId) throw new HttpError(400, 'appPackage: a mobile project needs the Android package, the iOS bundle ID, or both');
      // An emptied field is saved as removed, not left at its old value.
      if ('appPackage' in sent && !patch.appPackage) patch.appPackage = undefined;
      if ('iosBundleId' in sent && !patch.iosBundleId) patch.iosBundleId = undefined;
    }
    const updated = await store.updateProject(req.params.id, patch);
    // The browser keeps one tab per project URL: a changed list starts it afresh with the new tabs.
    const tabs = (p: typeof current) => JSON.stringify(projectWebTabs(p));
    if (tabs(updated) !== tabs(current)) { await closeLiveBrowser(req.params.id); forgetPortals(req.params.id); }
    return updated;
  });

  app.delete<{ Params: { id: string } }>('/api/v1/projects/:id', async (req) => {
    await closeLiveBrowser(req.params.id);
    forgetPortals(req.params.id);
    await store.deleteProject(req.params.id);
    // Its memories, session notes and sessions' text go with it, for good. Rules for all projects stay.
    ctx.memory.any?.forgetAll(req.params.id);
    return { deleted: true };
  });

  /** Dashboard counters for the project list. */
  app.get<{ Params: { id: string } }>('/api/v1/projects/:id/summary', async (req) => {
    const id = req.params.id;
    const [cases, bugs, scripts, runs, docs, sessions] = await Promise.all([
      store.testCases.list(id), store.bugs.list(id), store.scripts.list(id), store.runs.list(id), store.docs.list(id), store.sessions.list(id),
    ]);
    const last = runs[0];
    return {
      testCases: cases.length,
      passed: cases.filter((c) => c.status === 'passed').length,
      failed: cases.filter((c) => c.status === 'failed').length,
      openBugs: bugs.filter((b) => b.status !== 'closed').length,
      scripts: scripts.length,
      runs: runs.length,
      docs: docs.length,
      sessions: sessions.length,
      lastRun: last ? { id: last.id, status: last.status, startedAt: last.startedAt } : null,
    };
  });

  // ─── Documents ────────────────────────────────────────────────────────────
  app.get<{ Params: { id: string } }>('/api/v1/projects/:id/docs', (req) => store.docs.list(req.params.id));

  app.post<{ Params: { id: string } }>('/api/v1/projects/:id/docs', async (req) => {
    const b = parse(z.object({
      name: z.string().min(1).max(200),
      mime: z.string().max(200).default('application/octet-stream'),
      kind: z.enum(DOC_KINDS).optional(),
      base64: z.string().min(1),
    }), req.body);
    await store.getProject(req.params.id);
    const ext = (/\.[^.]+$/.exec(b.name.toLowerCase())?.[0] ?? '');
    if (ext === '.doc') throw new HttpError(400, `"${b.name}" is a legacy Word file — save it as .docx or PDF and upload again.`);
    if (!(DOC_EXTENSIONS as readonly string[]).includes(ext)) throw new HttpError(400, `"${b.name}": unsupported file type. Use ${DOC_EXTENSIONS.join(', ')}.`);
    // Size is checked before decoding, so an oversized upload never gets expanded in memory.
    const tooBig = (bytes: number) => new HttpError(413, `"${b.name}" is ${(bytes / 1048576).toFixed(1)} MB — documents are limited to 40 MB. Split it or export a smaller PDF.`);
    if (b.base64.length > maxBase64Length(MAX_DOC_BYTES)) throw tooBig(Math.floor(b.base64.length * 3 / 4));
    const data = Buffer.from(b.base64, 'base64');
    if (data.length === 0) throw new HttpError(400, `"${b.name}" is empty.`);
    if (data.length > MAX_DOC_BYTES) throw tooBig(data.length);
    // The stored type comes from the checked content, not from what the client claimed.
    const mime = detectDocType(b.name, ext, data);
    const text = await extractText(b.name, mime, data);
    return store.addDoc(req.params.id, b.name, data, { mime, kind: b.kind ?? guessKind(b.name), text });
  });

  app.put<{ Params: { id: string; docId: string } }>('/api/v1/projects/:id/docs/:docId', async (req) => {
    const { kind } = parse(z.object({ kind: z.enum(DOC_KINDS) }), req.body);
    return store.docs.update(req.params.id, req.params.docId, (d) => ({ ...d, kind }));
  });

  app.delete<{ Params: { id: string; docId: string } }>('/api/v1/projects/:id/docs/:docId', async (req) => {
    await store.removeDoc(req.params.id, req.params.docId);
    return { deleted: true };
  });

  app.get<{ Params: { id: string; docId: string } }>('/api/v1/projects/:id/docs/:docId/file', async (req, reply) => {
    const doc = await store.docs.get(req.params.id, req.params.docId);
    return reply.headers(downloadHeaders(doc.name, doc.mime)).send(createReadStream(doc.path));
  });
}
