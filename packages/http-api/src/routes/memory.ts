import type { FastifyInstance } from 'fastify';
import { MemoryError, formatRecall, formatRemember, type MemoryStore } from '@mobpilot/memory';
import { z } from 'zod';
import type { ServerContext } from '../context';
import { HttpError, parse } from '../util';

const Id = z.string().min(1).max(40);
const ProjectId = z.string().min(1).max(100);
const Scope = z.enum(['all', 'project']);
const About = z.array(z.string().min(1).max(80)).max(8);

/** A memory request the store refused, as the HTTP status it means. */
function asHttp(e: unknown): never {
  if (e instanceof MemoryError) {
    const status = e.code === 'not-found' ? 404 : e.code === 'not-allowed' ? 403 : e.code === 'limit' ? 429 : 400;
    throw new HttpError(status, e.message);
  }
  throw e;
}

const run = <T>(fn: () => T): T => {
  try {
    return fn();
  } catch (e) {
    return asHttp(e);
  }
};

/**
 * MobPilot's memory: the agents' tools (`remember`, `recall`, `forget`, through the MCP server, always scoped to the
 * session's own project) and the Memory tab in Settings. Like every route, they need MobPilot's token.
 */
export function registerMemoryRoutes(app: FastifyInstance, ctx: ServerContext): void {
  const { memory, store } = ctx;

  /** The store for agents: refused while memory is off. */
  const forAgents = (): MemoryStore => {
    const db = memory.live;
    if (!db) throw new HttpError(503, memory.status().reason ?? 'Memory is not available.');
    return db;
  };
  /** The store for the Memory tab: works while memory is turned off for agents, not when it could not start. */
  const forTab = (): MemoryStore => {
    const db = memory.any;
    if (!db) throw new HttpError(503, memory.status().reason ?? 'Memory is not available.');
    return db;
  };
  /** The calling agent's session must belong to the project it names. */
  const ownSession = async (projectId: string, sessionId: string): Promise<void> => {
    if (!await store.sessions.find(projectId, sessionId).catch(() => undefined)) throw new HttpError(404, 'No such session in this project.');
  };

  // ─── The agents' tools ────────────────────────────────────────────────────

  app.post('/api/v1/mcp/memory/remember', async (req) => {
    const b = parse(z.object({
      projectId: ProjectId,
      sessionId: Id.max(100),
      kind: z.enum(['rule', 'fact']),
      scope: Scope,
      title: z.string().min(1).max(400),
      text: z.string().max(8_000).default(''),
      from: z.enum(['user', 'agent', 'app']),
      quote: z.string().max(2_000).optional(),
      about: About.optional(),
      replaces: Id.optional(),
    }), req.body);
    await ownSession(b.projectId, b.sessionId);
    const db = forAgents();
    // The user's latest messages must be in the index before their words are checked.
    await memory.flush(b.sessionId);
    const r = run(() => db.remember({
      kind: b.kind, scope: b.scope, projectId: b.projectId, title: b.title, body: b.text, from: b.from, sessionId: b.sessionId,
      ...(b.quote ? { quote: b.quote } : {}), ...(b.about ? { about: b.about } : {}), ...(b.replaces ? { replaces: b.replaces } : {}),
    }));
    return { text: formatRemember(r), id: r.memory.id, status: r.memory.status };
  });

  app.post('/api/v1/mcp/memory/recall', async (req) => {
    const b = parse(z.object({
      projectId: ProjectId, sessionId: Id.max(100), query: z.string().min(1).max(500), kind: z.enum(['rule', 'fact', 'episode']).optional(),
    }), req.body);
    await ownSession(b.projectId, b.sessionId);
    const db = forAgents();
    await memory.flush();
    return { text: formatRecall(db.recall(b.query, { projectId: b.projectId, sessionId: b.sessionId, ...(b.kind ? { kind: b.kind } : {}) })) };
  });

  app.post('/api/v1/mcp/memory/forget', async (req) => {
    const b = parse(z.object({ projectId: ProjectId, sessionId: Id.max(100), id: Id, why: z.string().min(1).max(500) }), req.body);
    await ownSession(b.projectId, b.sessionId);
    const db = forAgents();
    const m = run(() => db.forget(b.id, { actor: 'agent', projectId: b.projectId, sessionId: b.sessionId, why: b.why }));
    return { text: `Forgot ${m.id} ("${m.title}"). The user can undo it in Settings → Memory.` };
  });

  // ─── The Memory tab ───────────────────────────────────────────────────────

  app.get('/api/v1/memory/status', async (req) => {
    const q = parse(z.object({ projectId: ProjectId.optional() }), req.query);
    const status = memory.status();
    const db = memory.any;
    return { ...status, ...(db ? { stats: db.stats(q.projectId), suggestions: db.sharedRules() } : {}) };
  });

  app.get('/api/v1/memory', async (req) => {
    const q = parse(z.object({
      projectId: ProjectId.optional(),
      scope: Scope.optional(),
      kind: z.enum(['rule', 'fact', 'episode']).optional(),
      status: z.enum(['active', 'review', 'replaced', 'archived', 'forgotten', 'closed']).optional(),
      trust: z.enum(['you', 'agent', 'app']).optional(),
      query: z.string().max(500).optional(),
      limit: z.coerce.number().int().min(1).max(500).optional(),
      offset: z.coerce.number().int().min(0).optional(),
    }), req.query);
    return forTab().list({ ...q, ...(q.query?.trim() ? { query: q.query } : { query: undefined }) });
  });

  app.get('/api/v1/memory/graph', async (req) => {
    const q = parse(z.object({ projectId: ProjectId.optional(), closed: z.enum(['0', '1']).optional() }), req.query);
    const projects = await store.listProjects().catch(() => []);
    const names = Object.fromEntries(projects.map((p) => [p.id, p.name]));
    return forTab().graph({ projectNames: names, ...(q.projectId ? { projectId: q.projectId } : {}), includeClosed: q.closed === '1' });
  });

  app.put('/api/v1/memory/layout', async (req) => {
    const b = parse(z.object({ positions: z.array(z.object({ id: z.string().min(1).max(100), x: z.number().finite(), y: z.number().finite() })).max(10_000) }), req.body);
    forTab().saveLayout(b.positions);
    return { saved: b.positions.length };
  });

  app.get('/api/v1/memory/export', async (_req, reply) => {
    const data = forTab().exportAll();
    void reply.header('content-disposition', `attachment; filename="mobpilot-memory-${data.exportedAt.slice(0, 10)}.json"`);
    return data;
  });

  app.post('/api/v1/memory', async (req) => {
    const b = parse(z.object({
      kind: z.enum(['rule', 'fact']), scope: Scope, projectId: ProjectId.optional(), title: z.string().min(1).max(400), text: z.string().max(8_000).default(''), about: About.optional(),
    }), req.body);
    if (b.scope === 'project') {
      if (!b.projectId) throw new HttpError(400, 'Pick the project this memory is for.');
      await store.getProject(b.projectId);
    }
    return run(() => forTab().add({ kind: b.kind, scope: b.scope, title: b.title, body: b.text, ...(b.projectId ? { projectId: b.projectId } : {}), ...(b.about ? { about: b.about } : {}) }));
  });

  /** "Use for all projects" on a suggestion: one rule everywhere, the copies closed into it. */
  app.post('/api/v1/memory/share', async (req) => {
    const b = parse(z.object({ ids: z.array(Id).min(1).max(50) }), req.body);
    return run(() => forTab().share(b.ids));
  });

  /** Deletes for good: one project's memory and sessions' text, or with no project everything. Asked first in the tab. */
  app.post('/api/v1/memory/forget-all', async (req) => {
    const b = parse(z.object({ projectId: ProjectId.optional(), confirm: z.literal('forget') }), req.body);
    return forTab().forgetAll(b.projectId);
  });

  app.get<{ Params: { id: string } }>('/api/v1/memory/:id', async (req) => {
    const id = parse(Id, req.params.id);
    const db = forTab();
    const m = db.get(id);
    if (!m) throw new HttpError(404, 'No such memory.');
    const session = m.sourceSessionId && m.originProjectId ? await store.sessions.find(m.originProjectId, m.sourceSessionId).catch(() => undefined) : undefined;
    return { memory: m, history: db.history(id), ...(session ? { session: { id: session.id, projectId: session.projectId, title: session.title } } : {}) };
  });

  app.patch<{ Params: { id: string } }>('/api/v1/memory/:id', async (req) => {
    const id = parse(Id, req.params.id);
    const b = parse(z.object({
      title: z.string().min(1).max(400).optional(), text: z.string().max(8_000).optional(), kind: z.enum(['rule', 'fact']).optional(), pinned: z.boolean().optional(), about: About.optional(),
    }).strict(), req.body);
    return run(() => forTab().edit(id, { ...(b.title !== undefined ? { title: b.title } : {}), ...(b.text !== undefined ? { body: b.text } : {}), ...(b.kind ? { kind: b.kind } : {}), ...(b.pinned !== undefined ? { pinned: b.pinned } : {}), ...(b.about ? { about: b.about } : {}) }));
  });

  app.post<{ Params: { id: string } }>('/api/v1/memory/:id/move', async (req) => {
    const id = parse(Id, req.params.id);
    const b = parse(z.object({ scope: Scope, projectId: ProjectId.optional() }), req.body);
    if (b.scope === 'project' && b.projectId) await store.getProject(b.projectId);
    return run(() => forTab().move(id, b.scope, b.projectId));
  });

  app.post<{ Params: { id: string } }>('/api/v1/memory/:id/approve', async (req) => run(() => forTab().approve(parse(Id, req.params.id))));
  app.post<{ Params: { id: string } }>('/api/v1/memory/:id/forget', async (req) => run(() => forTab().forget(parse(Id, req.params.id), { actor: 'you' })));
  app.post<{ Params: { id: string } }>('/api/v1/memory/:id/undo', async (req) => ({ changed: run(() => forTab().undo(parse(Id, req.params.id))) }));
}
