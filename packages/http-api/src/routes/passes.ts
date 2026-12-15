import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  APP_SURFACE, LIMITS, PRIORITIES, bugCaseCodes, bugSurface, bugTeamSurfaces, canTestOnWeb, casePlatform, caseSurface, modulePlatforms, orderPassCases, sessionSurfaceKey, surfaceName,
  type Bug, type PassItem, type PassScope, type Priority, type Project, type Script,
} from '@mobpilot/shared';
import type { ServerContext } from '../context';
import { Highlight } from '../services/bugs';
import {
  agentBug, canReach, frameworkReachable, nextBatch, passCases, passView, recordRetest, regressionGoal, retestGoal,
  sessionPass, sessionReach, startPass, unreachableReason, workingPass, type PassCaseFilter,
} from '../services/passes';
import { HttpError, parse } from '../util';

const PRIORITY = z.enum(['Critical', 'High', 'Medium', 'Low']);

/** Critical bugs first, then the oldest. */
const bugOrder = (a: Bug, b: Bug): number =>
  PRIORITIES.indexOf(a.severity) - PRIORITIES.indexOf(b.severity) || a.createdAt.localeCompare(b.createdAt);

/**
 * Where a pass runs. An Android project runs on a device, or on its web side alone when there is no device
 * (or the user picked the web); a web project always runs in the browser.
 */
function passTarget(project: Project, body: { deviceId?: string; target?: 'app' | 'web' }): { deviceId?: string; target?: 'web' } {
  if (project.platform !== 'android') return {};
  if (body.target === 'web' || !body.deviceId) {
    if (!canTestOnWeb(project)) throw new HttpError(400, body.target === 'web' ? 'Add a web URL to the project first (Projects → Edit project → Web URLs)' : 'Select a device first.');
    return { target: 'web' };
  }
  return { deviceId: body.deviceId };
}

/** Whether an item of `surface` is in the share of the member for `member` (web items no portal claims go to every web member). */
const inShare = (surface: string | undefined, member: string): boolean => surface === member || (surface === 'web' && member !== APP_SURFACE);

/** A script's surface in a team pass: the phone for Appium, else its portal when it is in the run. */
const passScriptSurface = (s: Pick<Script, 'framework' | 'portal'>, team: string[]): string =>
  s.framework === 'appium-wdio' ? APP_SURFACE : s.portal && team.includes(s.portal) ? s.portal : 'web';

/**
 * Bug retests and regression passes. Each one is a pass record (what it set out to check, and what it found)
 * worked through by one agent session; see services/passes.
 */
export function registerPassRoutes(app: FastifyInstance, ctx: ServerContext): void {
  const { store } = ctx;
  // Shared with the regenerate routes: starting a pass and starting a regeneration must not race.
  const startLock = (pid: string): string => `regenerate/${pid}`;

  /** Retest bugs the developers say are fixed: the given ones, or every open bug this session can reach. */
  app.post<{ Params: { pid: string } }>('/api/v1/projects/:pid/bugs/retest', async (req) => {
    const b = parse(z.object({
      bugIds: z.array(z.string().max(80)).max(200).optional(),
      deviceId: z.string().max(200).optional(),
      target: z.enum(['app', 'web']).optional(),
      notes: z.string().max(4000).optional(),
      /** One agent per surface (portal keys, "app" for the phone), each retesting the bugs on its surface. */
      team: z.object({ surfaces: z.array(z.string().min(1).max(80)).min(2).max(11) }).optional(),
    }), req.body);
    const pid = req.params.pid;
    const project = await store.getProject(pid);
    if (b.team) ctx.teams.validateSurfaces(project, b.team.surfaces, b.deviceId);
    const where = passTarget(project, b);
    const reach = sessionReach(project, where);
    return store.lock.run(startLock(pid), async () => {
      const all = await store.bugs.list(pid);
      let bugs: Bug[];
      if (b.bugIds?.length) {
        const byId = new Map(all.map((x) => [x.id, x]));
        bugs = [...new Set(b.bugIds)].map((id) => {
          const x = byId.get(id);
          if (!x) throw new HttpError(404, `bug ${id} not found`);
          return x;
        });
        const out = bugs.find((x) => !canReach(bugSurface(x, project), reach));
        if (out) {
          throw new HttpError(400, bugSurface(out, project) === 'app'
            ? `"${out.title}" is in the app: select a device to retest it.`
            : `"${out.title}" is on the web: add a web URL to the project to retest it.`);
        }
      } else {
        const open = all.filter((x) => x.status !== 'closed');
        bugs = open.filter((x) => canReach(bugSurface(x, project), reach)).sort(bugOrder);
        if (!bugs.length) throw new HttpError(400, open.length ? 'The open bugs are in the app: select a device to retest them.' : 'There are no open bugs to retest.');
      }
      const pass = await startPass(ctx, project, {
        kind: 'retest', scope: { retestBugs: true, runScripts: false, ...(where.target ? { target: where.target } : {}) },
        deviceId: where.deviceId, notes: b.notes,
        title: bugs.length === 1 ? `Retest: ${bugs[0]!.title}`.slice(0, 100) : `Retest ${bugs.length} bugs`,
        bugIds: bugs.map((x) => x.id), scriptIds: [], items: [], goal: retestGoal(bugs, b.notes),
        ...(b.team ? { team: { surfaces: b.team.surfaces, goalFor: (surface: string) => {
          const share = bugs.filter((x) => bugTeamSurfaces(x, project).some((s) => inShare(s, surface)));
          return share.length ? retestGoal(share, b.notes) : `None of the bugs is on ${surfaceName(project, surface)}: call get_bugs to confirm, answer your teammates' hand-offs (get_handoffs), then stop.`;
        } } } : {}),
      });
      return passView(ctx, pass);
    });
  });

  /** A regression pass: open bugs, then scripts, then the cases in scope (Critical first). */
  app.post<{ Params: { pid: string } }>('/api/v1/projects/:pid/regressions', async (req) => {
    const b = parse(z.object({
      modules: z.array(z.string().max(60)).max(300).optional(),
      priorities: z.array(PRIORITY).max(4).optional(),
      retestBugs: z.boolean().default(true),
      runScripts: z.boolean().default(true),
      deviceId: z.string().max(200).optional(),
      target: z.enum(['app', 'web']).optional(),
      notes: z.string().max(4000).optional(),
      /** "Run blocked again": only the cases that are blocked now, without bugs or scripts. */
      onlyBlocked: z.boolean().optional(),
      /** One agent per surface (portal keys, "app" for the phone), each running its own share of the pass. */
      team: z.object({ surfaces: z.array(z.string().min(1).max(80)).min(2).max(11) }).optional(),
    }), req.body);
    const pid = req.params.pid;
    const project = await store.getProject(pid);
    if (b.team) ctx.teams.validateSurfaces(project, b.team.surfaces, b.deviceId);
    const where = passTarget(project, b);
    const reach = sessionReach(project, where);
    const retestBugs = b.retestBugs && !b.onlyBlocked;
    const runScripts = b.runScripts && !b.onlyBlocked;
    const team = b.team ? [...new Set(b.team.surfaces)] : undefined;
    return store.lock.run(startLock(pid), async () => {
      const [cases, bugs, scripts] = await Promise.all([store.testCases.list(pid), store.bugs.list(pid), store.scripts.list(pid)]);
      const allModules = new Set(cases.map((c) => c.module));
      // Every module or every priority picked is the same as no filter.
      const modules = b.modules?.length && [...allModules].some((m) => !b.modules!.includes(m)) ? [...new Set(b.modules)] : undefined;
      const priorities: Priority[] | undefined = b.priorities?.length && PRIORITIES.some((p) => !b.priorities!.includes(p)) ? [...new Set(b.priorities)] : undefined;
      const platforms = modulePlatforms(project, cases);
      const items: PassItem[] = orderPassCases(b.onlyBlocked ? cases.filter((c) => c.status === 'blocked') : cases, { modules, priorities }).map((c) => {
        const platform = casePlatform(c, platforms);
        // A team pass: the surface whose agent runs the case; one left out of the run is not run.
        const surface = team ? caseSurface(c, project) : undefined;
        const offTeam = surface && surface !== 'web' && !team!.includes(surface) ? `Its surface (${surfaceName(project, surface)}) is not in this run` : undefined;
        const excluded = c.status === 'draft' ? 'Draft: not finished yet'
          : c.basis === 'clarification' ? 'Waiting for clarification from the PM/BA'
            : unreachableReason(platform, reach) ?? offTeam;
        return { code: c.code, title: c.title, module: c.module, priority: c.priority, platform, baseline: c.status, ...(surface ? { surface } : {}), ...(excluded ? { excluded } : {}) };
      });
      const inScope = new Set(items.map((i) => i.code));
      const runnable = new Set(items.filter((i) => !i.excluded).map((i) => i.code));
      const bugIds = retestBugs
        ? bugs.filter((x) => x.status !== 'closed' && canReach(bugSurface(x, project), reach)
          // With some modules picked, only the bugs of their cases (a bug's module is free text, its case code is not).
          && (!modules || bugCaseCodes(x).some((code) => inScope.has(code)))
          && (!priorities || priorities.includes(x.severity))).sort(bugOrder).map((x) => x.id)
        : [];
      const scriptIds = runScripts
        ? scripts.filter((s) => frameworkReachable(s.framework, reach) && (!modules && !priorities ? true : s.covers.some((c) => runnable.has(c))))
          .sort((x, y) => x.name.localeCompare(y.name)).map((s) => s.id)
        : [];
      if (!runnable.size && !bugIds.length && !scriptIds.length) {
        const reasons = [...new Set(items.map((i) => i.excluded).filter(Boolean))];
        throw new HttpError(400, items.length
          ? `Nothing in this scope can run in this session. ${items.length} case${items.length === 1 ? '' : 's'} left out: ${reasons.join('; ')}.`
          : b.onlyBlocked ? 'No test case is blocked in this scope.' : 'There is nothing to run in this scope: no test cases, open bugs or automation scripts.');
      }
      const scope: PassScope = {
        ...(modules ? { modules } : {}), ...(priorities ? { priorities } : {}),
        retestBugs, runScripts, ...(b.onlyBlocked ? { onlyBlocked: true } : {}), ...(where.target ? { target: where.target } : {}),
      };
      const pass = await startPass(ctx, project, {
        kind: 'regression', scope, deviceId: where.deviceId, notes: b.notes,
        title: b.onlyBlocked ? 'Run blocked again' : modules ? `Regression: ${modules.join(', ')}`.slice(0, 100) : 'Regression testing',
        bugIds, scriptIds, items,
        goal: regressionGoal({ bugs: bugIds.length, scripts: scriptIds.length, cases: runnable.size, excluded: items.length - runnable.size, modules, priorities, notes: b.notes, onlyBlocked: b.onlyBlocked }),
        ...(team ? { team: { surfaces: team, goalFor: (surface: string) => {
          const byId = new Map(bugs.map((x) => [x.id, x]));
          const byScript = new Map(scripts.map((x) => [x.id, x]));
          return regressionGoal({
            bugs: bugIds.filter((id) => bugTeamSurfaces(byId.get(id)!, project).some((s) => inShare(s, surface))).length,
            scripts: scriptIds.filter((id) => inShare(passScriptSurface(byScript.get(id)!, team), surface)).length,
            cases: items.filter((i) => !i.excluded && inShare(i.surface, surface)).length,
            excluded: items.length - runnable.size, modules, priorities, notes: b.notes, onlyBlocked: b.onlyBlocked,
          });
        } } } : {}),
      });
      return passView(ctx, pass);
    });
  });

  /** Every pass of the project, newest first (counts only). */
  app.get<{ Params: { pid: string } }>('/api/v1/projects/:pid/passes', async (req) => {
    const pid = req.params.pid;
    await store.getProject(pid);
    const [passes, bugs, runs] = await Promise.all([store.passes.list(pid), store.bugs.list(pid), store.runs.list(pid)]);
    return Promise.all(passes.filter((p) => p.sessionId).map((p) => passView(ctx, p, { bugs, runs })));
  });

  /** The pass the agent is working through right now, or null. */
  app.get<{ Params: { pid: string } }>('/api/v1/projects/:pid/passes/active', async (req) => {
    await store.getProject(req.params.pid);
    const w = await workingPass(ctx, req.params.pid);
    return w ? passView(ctx, w.pass) : null;
  });

  app.get<{ Params: { pid: string; id: string } }>('/api/v1/projects/:pid/passes/:id', async (req) => {
    return passView(ctx, await store.passes.get(req.params.pid, req.params.id), { detail: true });
  });

  /** A page of the pass's cases with their results, e.g. ?result=failed&module=WFAUTH. */
  app.get<{ Params: { pid: string; id: string }; Querystring: Record<string, string | undefined> }>('/api/v1/projects/:pid/passes/:id/cases', async (req) => {
    const q = parse(z.object({
      result: z.enum(['passed', 'failed', 'blocked', 'not-run', 'excluded', 'regressions']).optional(),
      module: z.string().max(60).optional(),
      offset: z.coerce.number().int().min(0).default(0),
      limit: z.coerce.number().int().min(1).max(500).default(100),
    }), req.query);
    const pass = await store.passes.get(req.params.pid, req.params.id);
    return passCases(ctx, pass, { ...q, result: q.result as PassCaseFilter | undefined });
  });

  // ─── MCP-facing endpoints (called by the mobpilot MCP server) ─────────────

  /** Bugs with everything needed to retest them: the session's own pass bugs by default. */
  app.get<{ Querystring: { projectId?: string; sessionId?: string; ids?: string; status?: string; offset?: string } }>('/api/v1/mcp/bugs', async (req) => {
    const pid = req.query.projectId;
    if (!pid) throw new HttpError(400, 'projectId required');
    const [project, all] = await Promise.all([store.getProject(pid), store.bugs.list(pid)]);
    const ids = req.query.ids?.split(',').map((s) => s.trim()).filter(Boolean);
    const { pass, session } = req.query.sessionId && !ids?.length && !req.query.status ? await sessionPass(ctx, pid, req.query.sessionId) : {};
    const byId = new Map(all.map((b) => [b.id, b]));
    // A team pass member retests the bugs on its own surface (web bugs no portal claims go to every web member).
    const mine = session?.role === 'member' && session.surface ? sessionSurfaceKey(session.surface) : undefined;
    const onMine = (s: string): boolean => !mine || s === mine || (mine !== APP_SURFACE && s === 'web');
    const ours = (b: Bug) => bugTeamSurfaces(b, project).some(onMine);
    const list = ids?.length ? ids.map((id) => byId.get(id)).filter((b): b is Bug => !!b)
      : pass ? pass.bugIds.map((id) => byId.get(id)).filter((b): b is Bug => !!b && ours(b))
        : req.query.status === 'all' ? all : all.filter((b) => b.status !== 'closed');
    const offset = Math.max(0, Math.floor(Number(req.query.offset) || 0));
    const notFound = ids?.filter((id) => !byId.has(id)) ?? [];
    return {
      total: list.length,
      offset,
      ...(notFound.length ? { notFound } : {}),
      bugs: list.slice(offset, offset + 30).map((b) => agentBug(b, project, pass ? { pass, mine: onMine } : {})),
    };
  });

  /** The agent's retest of a bug: fixed closes it, still failing reopens it, blocked leaves it. */
  app.post('/api/v1/mcp/retest', async (req) => {
    const b = parse(z.object({
      projectId: z.string(),
      sessionId: z.string(),
      bugId: z.string().max(80),
      /** A common bug: the place that was retested. */
      placeId: z.string().max(80).optional(),
      result: z.enum(['fixed', 'still-failing', 'blocked']),
      note: z.string().trim().min(1).max(LIMITS.longText),
      attempts: z.number().int().min(0).max(100),
      deviceId: z.string().max(200).optional(),
      tab: z.string().max(80).optional(),
      highlights: z.array(Highlight).max(5).optional(),
    }), req.body);
    ctx.agents.bind(b.sessionId, b.projectId);
    const r = await recordRetest(ctx, b);
    return { result: r.retest.result, status: r.bug.status, screenshot: r.retest.attachments[0] ?? null, text: r.text };
  });

  /** The next piece of a regression pass (bugs, then a script, then cases). */
  app.post('/api/v1/mcp/regression/next', async (req) => {
    const b = parse(z.object({ projectId: z.string(), sessionId: z.string(), limit: z.number().int().min(1).max(20).optional() }), req.body);
    return nextBatch(ctx, b.projectId, b.sessionId, b.limit ?? 5);
  });
}
