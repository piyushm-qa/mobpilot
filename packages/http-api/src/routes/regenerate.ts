import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { isScopeDoc, projectUrlName, projectUrls, type RegenerationView, type Session, type TestCaseRegeneration } from '@mobpilot/shared';
import { newId, now } from '@mobpilot/store';
import type { ServerContext } from '../context';
import { cleanupGoal, diffRegeneration, inRegenerationScope, regenerationGoal } from '../services/regeneration';
import { assertNoWorkingPass } from '../services/passes';
import { HttpError, parse } from '../util';
import { Depth, nextCode } from '../services/testcases';

/**
 * "Regenerate test cases" flow:
 *   start → the cases in scope are deleted (a copy is kept) → the agent writes a new set, numbered
 *   from 001 again → review → keep the new set, or restore the copy (which removes the new set).
 */
export function registerRegenerateRoutes(app: FastifyInstance, ctx: ServerContext): void {
  const { store, agents } = ctx;
  const changed = (projectId: string): void => ctx.bus.publish({ type: 'testcases.changed', timestamp: now(), projectId });

  const working = (s: Pick<Session, 'id' | 'status'> | undefined): boolean => agents.isWorking(s);
  const sessionWorking = async (projectId: string, sessionId: string): Promise<boolean> =>
    working(await store.sessions.find(projectId, sessionId));

  /** Whether a clean-up removed a case, or merged something into one. */
  const cleanupChanges = async (pid: string, r: TestCaseRegeneration): Promise<boolean> => {
    const { deleted, changed } = diffRegeneration(r, await store.testCases.list(pid));
    return deleted.length > 0 || !!changed?.length;
  };

  /** The regeneration or clean-up still running or awaiting review; moves it to review once its agent has finished. */
  const active = async (pid: string): Promise<TestCaseRegeneration | undefined> => {
    const r = (await store.regenerations.list(pid)).find((x) => x.state === 'running' || x.state === 'review');
    if (r?.state === 'running' && !(await sessionWorking(pid, r.sessionId))) {
      // A clean-up that changed nothing leaves nothing to review.
      const unchanged = r.kind === 'cleanup' && !(await cleanupChanges(pid, r));
      const next = await store.regenerations.update(pid, r.id, (c) => ({ ...c, state: unchanged ? 'kept' : 'review' }));
      return unchanged ? undefined : next;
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
      depth: Depth.optional(),
    }), req.body);
    const pid = req.params.pid;
    await store.getProject(pid);
    // One at a time per project: two clicks must not start two agents rewriting the same cases.
    return store.lock.run(`regenerate/${pid}`, async () => {
      if (await active(pid)) throw new HttpError(409, 'A regeneration is already in progress or waiting for your review. Finish it first.');
      if (await liveGeneration(pid)) throw new HttpError(409, 'Test cases are being generated right now. Wait for it to finish or stop it first.');
      // A running pass is executing these cases: deleting them would leave it nothing to run.
      await assertNoWorkingPass(ctx, pid);
      const snapshot = (await store.testCases.list(pid)).filter((c) => inRegenerationScope(b, c));
      if (!snapshot.length) {
        throw new HttpError(400, b.module ? `There are no test cases in module ${b.module}` : 'There are no test cases to regenerate yet');
      }
      // The old cases go first, so the agent writes a new set (numbered from 001 again) instead of
      // editing them. The copy in `snapshot` is what Restore brings back.
      for (const tc of snapshot) await store.testCases.remove(pid, tc.id);
      let session: Session;
      try {
        session = await agents.start({
          projectId: pid, mode: 'regenerate', deviceId: b.deviceId, ...(b.depth ? { depth: b.depth } : {}),
          title: b.module ? `Regenerate ${b.module} test cases` : 'Regenerate test cases',
          goal: regenerationGoal(snapshot, b.module, b.instructions),
        });
      } catch (err) {
        // No agent, no regeneration: the user keeps the cases they had.
        for (const tc of snapshot) await store.testCases.put(tc);
        throw err;
      }
      const ts = now();
      const r = await store.regenerations.put({
        id: newId('rgn'), projectId: pid, sessionId: session.id, module: b.module, instructions: b.instructions?.trim() || undefined,
        state: 'running', snapshot, createdAt: ts, updatedAt: ts,
      });
      changed(pid);
      return view(r);
    });
  });

  // ─── Clean up: merge and remove the cases nobody needs ──────────────────────

  /** The agent suggests which cases to merge or remove; nothing goes before the user approves it. */
  app.post<{ Params: { pid: string } }>('/api/v1/projects/:pid/testcases/cleanup', async (req) => {
    const b = parse(z.object({ instructions: z.string().max(4000).optional(), depth: Depth.optional() }), req.body ?? {});
    const pid = req.params.pid;
    await store.getProject(pid);
    return store.lock.run(`regenerate/${pid}`, async () => {
      if (await active(pid)) throw new HttpError(409, 'A clean-up or regeneration is already in progress or waiting for your review. Finish it first.');
      if (await liveGeneration(pid)) throw new HttpError(409, 'Test cases are being generated right now. Wait for it to finish or stop it first.');
      await assertNoWorkingPass(ctx, pid);
      const snapshot = await store.testCases.list(pid);
      if (!snapshot.length) throw new HttpError(400, 'There are no test cases to clean up yet');
      const session = await agents.start({
        projectId: pid, mode: 'cleanup', title: 'Clean up test cases', goal: cleanupGoal(snapshot, b.instructions), ...(b.depth ? { depth: b.depth } : {}),
      });
      const ts = now();
      const r = await store.regenerations.put({
        id: newId('rgn'), projectId: pid, sessionId: session.id, kind: 'cleanup', instructions: b.instructions?.trim() || undefined,
        state: 'running', snapshot, createdAt: ts, updatedAt: ts,
      });
      changed(pid);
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
    const b = parse(z.object({ instructions: z.string().max(4000).optional(), platform: z.enum(['app', 'web']).optional(), depth: Depth.optional() }), req.body ?? {});
    const pid = req.params.pid;
    const project = await store.getProject(pid);
    const urls = projectUrls(project).map((u) => `${projectUrlName(u)} ${u.url}`).join('; ');
    const web = urls ? ` (${urls})` : '';
    return store.lock.run(`regenerate/${pid}`, async () => {
      const docs = (await store.docs.list(pid)).filter(isScopeDoc);
      if (!docs.length) throw new HttpError(400, 'Upload the scope of work (SOW, PRD or a spec) first: test cases are generated from it');
      if (await liveGeneration(pid)) throw new HttpError(409, 'Test cases are already being generated for this project');
      if (await active(pid)) throw new HttpError(409, 'A regeneration is in progress or waiting for your review. Finish it first.');
      const existing = (await store.testCases.list(pid)).length;
      const goal = [
        `Generate test cases from: ${docs.map((d) => d.name).join(', ')}.`,
        existing ? `${existing} test cases already exist: keep them and add only what is missing.` : '',
        b.platform === 'app' ? 'Write cases for the mobile app only (platform "app"): not for the website or web portals.'
          : b.platform === 'web' ? `Write cases for the web side only (platform "web")${web}: not for the mobile app.`
            : `When the documents cover a mobile app and a website or web portal${web}, write each surface's cases as separate modules with platform "app" (mobile) or "web" and a moduleName on every case; "both" only for parity and cross-surface cases.`,
        'Follow test-case-writer: only what the documents ask for, every case traced to its section, phase and requirement classification.',
        b.instructions?.trim() ? `\nFocus / notes:\n${b.instructions.trim()}` : '',
      ].filter(Boolean).join('\n');
      const session = await agents.start({ projectId: pid, mode: 'testcases', ...(b.depth ? { depth: b.depth } : {}), goal, title: b.platform ? `Generate ${b.platform} test cases` : 'Generate test cases' });
      return { session: { id: session.id, status: session.status, live: true }, saved: 0 };
    });
  });

  /** Keep the new set. The old cases (deleted at the start) can no longer be restored. */
  app.post<{ Params: { pid: string; id: string } }>('/api/v1/projects/:pid/testcases/regeneration/:id/keep', async (req) => {
    const pid = req.params.pid;
    const r = await getOwn(pid, req.params.id);
    if (await sessionWorking(pid, r.sessionId)) throw new HttpError(409, 'The agent is still working on it. Wait for it to finish or stop it first.');
    await store.regenerations.update(pid, r.id, (c) => ({ ...c, state: 'kept' }));
    changed(pid);
    return { kept: true };
  });

  /** Put the cases back exactly as they were before the regeneration (stops its agent first). */
  app.post<{ Params: { pid: string; id: string } }>('/api/v1/projects/:pid/testcases/regeneration/:id/restore', async (req) => {
    const pid = req.params.pid;
    const r = await getOwn(pid, req.params.id);
    if (agents.isLive(r.sessionId)) await agents.stop(pid, r.sessionId);
    const diff = diffRegeneration(r, await store.testCases.list(pid));
    if (r.kind === 'cleanup') {
      // The removed cases come back, and the ones they were merged into read as before. Every other case keeps what
      // happened to it since (a result, an edit of its notes).
      const undo = new Set([...diff.deleted, ...(diff.changed ?? [])].map((c) => c.id));
      const back = r.snapshot.filter((c) => undo.has(c.id));
      for (const tc of back) await store.testCases.put(tc);
      await store.regenerations.update(pid, r.id, (c) => ({ ...c, state: 'restored' }));
      changed(pid);
      return { restored: back.length, removedAdded: 0 };
    }
    for (const tc of diff.added) await store.testCases.remove(pid, tc.id);
    // A case added by hand during the regeneration may have taken the code of a deleted case
    // (numbering restarted at 001): it keeps its content and moves to the next free code.
    const oldCodes = new Set(r.snapshot.map((c) => c.code));
    const oldIds = new Set(r.snapshot.map((c) => c.id));
    const others = (await store.testCases.list(pid)).filter((c) => !oldIds.has(c.id));
    const taken = [...r.snapshot, ...others.filter((c) => !oldCodes.has(c.code))];
    for (const tc of others.filter((c) => oldCodes.has(c.code))) {
      const moved = { ...tc, code: nextCode(taken, tc.module), updatedAt: now() };
      taken.push(moved);
      await store.testCases.put(moved);
    }
    for (const tc of r.snapshot) await store.testCases.put(tc);
    await store.regenerations.update(pid, r.id, (c) => ({ ...c, state: 'restored' }));
    changed(pid);
    return { restored: r.snapshot.length, removedAdded: diff.added.length };
  });
}
