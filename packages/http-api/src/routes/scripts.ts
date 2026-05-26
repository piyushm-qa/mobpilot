import type { FastifyInstance } from 'fastify';
import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { join } from 'node:path';
import { sendSse } from '../sse';
import { getOrCreateWebRunner, closeWebRunner } from '@mobpilot/web-runner';
import { runMaestroFlow } from '@mobpilot/maestro-runner';

type ScriptLanguage = 'yaml' | 'javascript';

interface ScriptDoc {
  language: ScriptLanguage;
  content: string;
}

interface ScriptsOptions {
  scriptsRoot: string;
}

// Per-session SSE listeners — when content changes, every open editor gets notified.
const listeners = new Map<string, Set<(doc: ScriptDoc) => void>>();

function key(projectId: string, sessionId: string): string {
  return `${projectId}/${sessionId}`;
}

function emit(projectId: string, sessionId: string, doc: ScriptDoc): void {
  const set = listeners.get(key(projectId, sessionId));
  if (!set) return;
  for (const fn of set) { try { fn(doc); } catch { /* ignore */ } }
}

function fileFor(root: string, projectId: string, sessionId: string, language: ScriptLanguage): string {
  return join(root, projectId, `${sessionId}.${language === 'yaml' ? 'yaml' : 'js'}`);
}

async function tryRead(path: string): Promise<string | null> {
  try { await access(path); return await readFile(path, 'utf8'); }
  catch { return null; }
}

export function registerScriptRoutes(app: FastifyInstance, opts: ScriptsOptions): void {
  const root = opts.scriptsRoot;

  // Read the current script.
  app.get<{
    Params: { projectId: string; sessionId: string };
    Querystring: { lang?: ScriptLanguage };
  }>('/api/v1/scripts/:projectId/:sessionId', async (req) => {
    const language: ScriptLanguage = req.query.lang ?? 'yaml';
    const content = (await tryRead(fileFor(root, req.params.projectId, req.params.sessionId, language))) ?? '';
    return { language, content };
  });

  // Write (replace) the script. Agent calls this via the write_script MCP tool;
  // the user calls it when they hit Save in the Monaco editor.
  app.post<{
    Params: { projectId: string; sessionId: string };
    Body: { content?: string; language?: ScriptLanguage };
  }>('/api/v1/scripts/:projectId/:sessionId', async (req, reply) => {
    const { content, language } = req.body ?? {};
    if (typeof content !== 'string') {
      return reply.status(400).send({ error: 'body must include `content` string' });
    }
    const lang: ScriptLanguage = language ?? 'yaml';
    await mkdir(join(root, req.params.projectId), { recursive: true });
    await writeFile(fileFor(root, req.params.projectId, req.params.sessionId, lang), content, 'utf8');
    emit(req.params.projectId, req.params.sessionId, { language: lang, content });
    return { ok: true };
  });

  // SSE stream so the editor + agent both see live updates as either side writes.
  app.get<{
    Params: { projectId: string; sessionId: string };
    Querystring: { lang?: ScriptLanguage };
  }>('/api/v1/scripts/:projectId/:sessionId/stream', async (req, reply) => {
    const k = key(req.params.projectId, req.params.sessionId);
    const queue: ScriptDoc[] = [];
    let next: ((doc: ScriptDoc | null) => void) | null = null;

    const listener = (d: ScriptDoc): void => {
      if (next) { const r = next; next = null; r(d); }
      else queue.push(d);
    };
    const set = listeners.get(k) ?? new Set();
    set.add(listener);
    listeners.set(k, set);

    reply.raw.on('close', () => {
      const s = listeners.get(k);
      if (s) { s.delete(listener); if (s.size === 0) listeners.delete(k); }
      if (next) { const r = next; next = null; r(null); }
    });

    // Hydrate the editor with the current content on connect.
    const language: ScriptLanguage = req.query.lang ?? 'yaml';
    const initial = (await tryRead(fileFor(root, req.params.projectId, req.params.sessionId, language))) ?? '';
    queue.push({ language, content: initial });

    async function* gen(): AsyncGenerator<unknown> {
      while (true) {
        const item = queue.shift() ?? await new Promise<ScriptDoc | null>((r) => { next = r; });
        if (!item) break;
        yield item;
      }
    }
    void sendSse(reply, gen());
  });

  // Run the current script via the right runner.
  app.post<{
    Params: { projectId: string; sessionId: string };
    Body: { platform?: 'Mob' | 'Web'; deviceId?: string; startUrl?: string };
  }>('/api/v1/scripts/:projectId/:sessionId/run', async (req, reply) => {
    const platform = req.body?.platform ?? 'Mob';
    const language: ScriptLanguage = platform === 'Web' ? 'javascript' : 'yaml';
    const content = await tryRead(fileFor(root, req.params.projectId, req.params.sessionId, language));
    if (!content || content.trim().length === 0) {
      return reply.status(400).send({ error: 'No script to run. Write one first.' });
    }

    if (platform === 'Web') {
      const runner = getOrCreateWebRunner(req.params.projectId);
      if (!runner.isRunning()) {
        await runner.start();
        if (req.body?.startUrl) await runner.goto(req.body.startUrl);
      }
      return runner.runScript(content);
    }
    return runMaestroFlow(content, req.body?.deviceId);
  });

  // Close the web runner when leaving Studio.
  app.delete<{ Params: { projectId: string } }>(
    '/api/v1/scripts/:projectId/runner',
    async (req) => {
      await closeWebRunner(req.params.projectId);
      return { closed: true };
    },
  );

  // ─── Web runner control surface — used by the Studio mirror + URL bar ────
  // Auto-starts the runner on first hit so the mirror "just works" the moment
  // the user lands in a Web project.

  app.post<{ Params: { projectId: string }; Body: { startUrl?: string } }>(
    '/api/v1/web-runner/:projectId/start',
    async (req) => {
      const runner = getOrCreateWebRunner(req.params.projectId);
      if (!runner.isRunning()) {
        await runner.start();
        if (req.body?.startUrl) await runner.goto(req.body.startUrl);
      }
      return { running: true, url: runner.currentUrl() };
    },
  );

  app.get<{ Params: { projectId: string }; Querystring: { startUrl?: string } }>(
    '/api/v1/web-runner/:projectId/screenshot',
    async (req, reply) => {
      const runner = getOrCreateWebRunner(req.params.projectId);
      if (!runner.isRunning()) {
        await runner.start();
        if (req.query.startUrl) await runner.goto(req.query.startUrl);
      }
      const png = await runner.screenshot();
      return reply.type('image/png').send(png);
    },
  );

  app.post<{ Params: { projectId: string }; Body: { url: string } }>(
    '/api/v1/web-runner/:projectId/goto',
    async (req, reply) => {
      if (!req.body?.url) return reply.status(400).send({ error: 'url required' });
      const runner = getOrCreateWebRunner(req.params.projectId);
      if (!runner.isRunning()) await runner.start();
      await runner.goto(req.body.url);
      return { url: runner.currentUrl() };
    },
  );

  app.post<{ Params: { projectId: string; action: 'back' | 'forward' | 'reload' } }>(
    '/api/v1/web-runner/:projectId/:action',
    async (req, reply) => {
      const { action } = req.params;
      if (!['back', 'forward', 'reload'].includes(action)) {
        return reply.status(400).send({ error: 'action must be back, forward, or reload' });
      }
      const runner = getOrCreateWebRunner(req.params.projectId);
      if (!runner.isRunning()) return reply.status(400).send({ error: 'runner not started' });
      if (action === 'back')    await runner.back();
      if (action === 'forward') await runner.forward();
      if (action === 'reload')  await runner.reload();
      return { url: runner.currentUrl() };
    },
  );
}
