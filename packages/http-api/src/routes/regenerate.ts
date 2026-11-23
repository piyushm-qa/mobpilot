import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { hasAppAndWeb, isScopeDoc, projectUrlName, projectUrls, type RegenerationView, type Session, type TestCaseRegeneration } from '@mobpilot/shared';
import { newId, now } from '@mobpilot/store';
import type { ServerContext } from '../context';
import { diffRegeneration, inRegenerationScope, regenerationGoal } from '../services/regeneration';
import { HttpError, parse } from '../util';

/**
 * "Regenerate test cases" flow:
 *   start → the agent rewrites the cases in scope (codes kept) → review the changes →
 *   keep them (optionally deleting cases the agent marked obsolete) or restore the copy.
 * The agent never deletes a case; only the user does, from the review.
 */
export function registerRegenerateRoutes(app: FastifyInstance, ctx: ServerContext): void {
  const { store, agents } = ctx;
  const changed = (projectId: string): void => ctx.bus.publish({ type: 'testcases.changed', timestamp: now(), projectId });

  /**
   * Whether the agent is still working on a session. The agent process stays alive after a turn (so the
   * user can keep chatting), so "alive" is not enough: it is working while running or waiting for an answer.
   */
  const working = (s: Pick<Session, 'id' | 'status'> | undefined): boolean =>
    !!s && agents.isLive(s.id) && (s.status === 'running' || s.status === 'waiting');
  const sessionWorking = async (projectId: string, sessionId: string): Promise<boolean> =>
    working(await store.sessions.find(projectId, sessionId));

  /** The regeneration still running or awaiting review; moves it to review once its agent has finished. */
  const active = async (pid: string): Promise<TestCaseRegeneration | undefined> => {
    const r = (await store.regenerations.list(pid)).find((x) => x.state === 'running' || x.state === 'review');
    if (r?.state === 'running' && !(await sessionWorking(pid, r.sessionId))) {
      return store.regenerations.update(pid, r.id, (c) => ({ ...c, state: 'review' }));
    }
    return r;
  };

  const view = async (r: TestCaseRegeneration): Promise<RegenerationView> => {
    const session = await store.sessions.find(r.projectId, r.sessionId);
    const { snapshot, ...rest } = r;
    return {
      regeneration: { ...rest, total: snapshot.length },
      // live = the agent is still working on it (a reply from the user can set it working again).
      session: { id: r.sessionId, status: session?.status ?? 'stopped', live: working(session) },
      diff: diffRegeneration(r, await store.testCases.list(r.projectId)),
    };
  };

  const getOwn = async (pid: string, id: string): Promise<TestCaseRegeneration> => {
    const r = await store.regenerations.get(pid, id);
    if (r.state === 'kept' || r.state === 'restored') throw new HttpError(409, `This regeneration was already ${r.state === 'kept' ? 'kept' : 'restored'}`);
    return r;
  };

  app.get<{ Params: { pid: string } }>('/api/v1/projects/:pid/testcases/regeneration', async (req) => {
    await store.getProject(req.params.pid);
    const r = await active(req.params.pid);
    return r ? view(r) : null;
  });

  app.post<{ Params: { pid: string } }>('/api/v1/projects/:pid/testcases/regenerate', async (req) => {
    const b = parse(z.object({
      module: z.string().trim().min(1).max(60).optional(),
      instructions: z.string().max(4000).optional(),
      deviceId: z.string().max(200).optional(),
    }), req.body);
    const pid = req.params.pid;
    await store.getProject(pid);
    // One at a time per project: two clicks must not start two agents rewriting the same cases.
    return store.lock.run(`regenerate/${pid}`, async () => {
      if (await active(pid)) throw new HttpError(409, 'A regeneration is already in progress or waiting for your review. Finish it first.');
      if (await liveGeneration(pid)) throw new HttpError(409, 'Test cases are being generated right now. Wait for it to finish or stop it first.');
      const snapshot = (await store.testCases.list(pid)).filter((c) => inRegenerationScope(b, c));
      if (!snapshot.length) {
        throw new HttpError(400, b.module ? `There are no test cases in module ${b.module}` : 'There are no test cases to regenerate yet');
      }
      const session = await agents.start({
        projectId: pid, mode: 'regenerate', deviceId: b.deviceId,
        title: b.module ? `Regenerate ${b.module} test cases` : 'Regenerate test cases',
        goal: regenerationGoal(snapshot, b.module, b.instructions),
      });
      const ts = now();
      const r = await store.regenerations.put({
        id: newId('rgn'), projectId: pid, sessionId: session.id, module: b.module, instructions: b.instructions?.trim() || undefined,
        state: 'running', snapshot, obsolete: [], createdAt: ts, updatedAt: ts,
      });
      return view(r);
    });
  });

  // ─── Generate test cases from the scope documents (SOW, PRD, spec…) ─────────

  /** The "generate test cases" session the agent is still working on, if any. */
  const liveGeneration = async (pid: string): Promise<Session | undefined> =>
    (await store.sessions.list(pid)).find((s) => s.mode === 'testcases' && working(s));

  app.get<{ Params: { pid: string } }>('/api/v1/projects/:pid/testcases/generation', async (req) => {
    const pid = req.params.pid;
    await store.getProject(pid);
    const s = await liveGeneration(pid);
    if (!s) return null;
    const saved = (await store.testCases.list(pid)).filter((c) => c.sessionId === s.id).length;
    return { session: { id: s.id, status: s.status, live: true }, saved };
  });

  app.post<{ Params: { pid: string } }>('/api/v1/projects/:pid/testcases/generate', async (req) => {
    const b = parse(z.object({ instructions: z.string().max(4000).optional(), platform: z.enum(['app', 'web']).optional() }), req.body ?? {});
    const pid = req.params.pid;
    const project = await store.getProject(pid);
    const split = hasAppAndWeb(project);
    if (b.platform && !split) throw new HttpError(400, 'This project has no separate app and web side: add a web URL to the Android project first');
    const web = projectUrls(project).map((u) => `${projectUrlName(u)} ${u.url}`).join('; ');
    return store.lock.run(`regenerate/${pid}`, async () => {
      const docs = (await store.docs.list(pid)).filter(isScopeDoc);
      if (!docs.length) throw new HttpError(400, 'Upload the scope of work (SOW, PRD or a spec) first: test cases are generated from it');
      if (await liveGeneration(pid)) throw new HttpError(409, 'Test cases are already being generated for this project');
      if (await active(pid)) throw new HttpError(409, 'A regeneration is in progress or waiting for your review. Finish it first.');
      const existing = (await store.testCases.list(pid)).length;
      const goal = [
        `Generate test cases from: ${docs.map((d) => d.name).join(', ')}.`,
        existing ? `${existing} test cases already exist: keep them and add only what is missing.` : '',
        b.platform === 'app' ? 'Write cases for the Android app only (platform "app"): not for the web side.'
          : b.platform === 'web' ? `Write cases for the web side only (platform "web"): ${web}. Not for the Android app.`
            : split ? `Write the Android app's cases and the web side's cases (${web}) as separate modules, with platform "app" or "web" and a moduleName on every case; "both" only for parity and cross-surface cases.` : '',
        b.instructions?.trim() ? `\nFocus / notes:\n${b.instructions.trim()}` : '',
      ].filter(Boolean).join('\n');
      const session = await agents.start({ projectId: pid, mode: 'testcases', goal, title: b.platform ? `Generate ${b.platform} test cases` : 'Generate test cases' });
      return { session: { id: session.id, status: session.status, live: true }, saved: 0 };
    });
  });

  /** Agent tool `suggest_test_case_removal`: only for the session that runs this project's regeneration. */
  app.post<{ Params: { pid: string } }>('/api/v1/projects/:pid/testcases/regeneration/suggest-removal', async (req) => {
    const b = parse(z.object({
      sessionId: z.string().min(1),
      cases: z.array(z.object({ code: z.string().trim().min(1).max(40), reason: z.string().trim().min(1).max(1000) })).min(1).max(100),
    }), req.body);
    const pid = req.params.pid;
    const r = (await store.regenerations.list(pid)).find((x) => (x.state === 'running' || x.state === 'review') && x.sessionId === b.sessionId);
    if (!r) throw new HttpError(409, 'Only a test-case regeneration session can suggest removals');
    const codes = new Set((await store.testCases.list(pid)).map((c) => c.code));
    const known = b.cases.filter((c) => codes.has(c.code));
    const unknown = b.cases.filter((c) => !codes.has(c.code)).map((c) => c.code);
    await store.regenerations.update(pid, r.id, (cur) => {
      const merged = new Map(cur.obsolete.map((o) => [o.code, o.reason]));
      for (const c of known) merged.set(c.code, c.reason);
      return { ...cur, obsolete: [...merged].map(([code, reason]) => ({ code, reason })) };
    });
    return { recorded: known.map((c) => c.code), unknown };
  });

  /** Keep the regenerated cases; optionally delete some of the cases the agent marked obsolete. */
  app.post<{ Params: { pid: string; id: string } }>('/api/v1/projects/:pid/testcases/regeneration/:id/keep', async (req) => {
    const b = parse(z.object({ remove: z.array(z.string().max(40)).max(500).default([]) }), req.body ?? {});
    const pid = req.params.pid;
    const r = await getOwn(pid, req.params.id);
    if (await sessionWorking(pid, r.sessionId)) throw new HttpError(409, 'The agent is still working on it. Wait for it to finish or stop it first.');
    const allowed = new Set(r.obsolete.map((o) => o.code));
    const notSuggested = b.remove.filter((c) => !allowed.has(c));
    if (notSuggested.length) throw new HttpError(400, `Not suggested for removal: ${notSuggested.join(', ')}`);
    const current = await store.testCases.list(pid);
    let removed = 0;
    for (const code of new Set(b.remove)) {
      const tc = current.find((c) => c.code === code);
      if (tc) { await store.testCases.remove(pid, tc.id); removed += 1; }
    }
    await store.regenerations.update(pid, r.id, (c) => ({ ...c, state: 'kept' }));
    changed(pid);
    return { kept: true, removed };
  });

  /** Put the cases back exactly as they were before the regeneration (stops its agent first). */
  app.post<{ Params: { pid: string; id: string } }>('/api/v1/projects/:pid/testcases/regeneration/:id/restore', async (req) => {
    const pid = req.params.pid;
    const r = await getOwn(pid, req.params.id);
    if (agents.isLive(r.sessionId)) await agents.stop(pid, r.sessionId);
    const diff = diffRegeneration(r, await store.testCases.list(pid));
    for (const tc of diff.added) await store.testCases.remove(pid, tc.id);
    for (const tc of r.snapshot) await store.testCases.put(tc);
    await store.regenerations.update(pid, r.id, (c) => ({ ...c, state: 'restored' }));
    changed(pid);
    return { restored: r.snapshot.length, removedAdded: diff.added.length };
  });
}
