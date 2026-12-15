import type { z } from 'zod';
import {
  BLOCKED_REASON_LABEL, BUG_RETEST_LABEL, bugSurface, canTestOnWeb, countPassCases, isEnvironmentError, latestPassResults, minRetestAttempts,
  bugCaseCodes, bugTeamSurfaces, isCommonBug, passBugCounts, passCaseOpen, passModules, passRetest, passScriptCounts, passScriptRuns,
  placeLabel, placeRetest, placeTeamSurface, placesLeft, reopenStatus, wrapUntrusted,
  type BlockedReason, type Bug, type BugRetest, type BugRetestResult, type CasePlatform, type PassCaseResult, type PassCaseStatus, type PassItem,
  type PassKind, type PassScope, type PassView, type Project, type Run, type Script, type ScriptFramework, type Session, type TestPass,
  APP_SURFACE, bugPortal, isWorkingStatus, sessionSurfaceKey,
} from '@mobpilot/shared';
import { isUdid } from '@mobpilot/core-engine';
import { newId, now } from '@mobpilot/store';
import type { ServerContext } from '../context';
import { HttpError } from '../util';
import { captureEvidence, environmentLine, type Highlight } from './bugs';
import { resolvePortal } from './web-portals';

// ─── What a session can reach ─────────────────────────────────────────────────

/**
 * The app needs a device; the web side needs a browser (a web project, or a mobile project with web URLs).
 * `appScripts`: Appium scripts can run on the device, which today means an Android device (missing = same as `app`).
 */
export interface Reach { app: boolean; web: boolean; appScripts?: boolean }

export function sessionReach(project: Project, s: { deviceId?: string; target?: 'web' }): Reach {
  if (project.platform === 'web') return { app: false, web: true };
  const app = !!s.deviceId && s.target !== 'web';
  return { app, web: canTestOnWeb(project), appScripts: app && !isUdid(s.deviceId!) };
}

export const canReach = (platform: CasePlatform, r: Reach): boolean =>
  platform === 'both' ? r.app && r.web : platform === 'app' ? r.app : r.web;

/** Why a case cannot run in this session, or undefined when it can. */
export function unreachableReason(platform: CasePlatform, r: Reach): string | undefined {
  if (canReach(platform, r)) return undefined;
  if (platform === 'web' || (platform === 'both' && r.app)) return 'Needs the web: add a web URL to the project';
  return 'Needs a device: start the pass with a device';
}

export const frameworkReachable = (f: ScriptFramework, r: Reach): boolean => (f === 'appium-wdio' ? r.appScripts ?? r.app : r.web);

// ─── Pass lookup ──────────────────────────────────────────────────────────────

/** The pass a session works through (through the session's own record, never by scanning every pass). */
export async function sessionPass(ctx: ServerContext, pid: string, sessionId: string): Promise<{ session?: Session; pass?: TestPass }> {
  const session = await ctx.store.sessions.find(pid, sessionId).catch(() => undefined);
  if (!session?.passId) return { session };
  return { session, pass: await ctx.store.passes.find(pid, session.passId) };
}

/** The pass the agent is working through in this project right now, if any. */
export async function workingPass(ctx: ServerContext, pid: string): Promise<{ session: Session; pass: TestPass } | undefined> {
  const s = (await ctx.agents.workingSessions()).find((x) => x.projectId === pid && x.passId);
  const pass = s?.passId ? await ctx.store.passes.find(pid, s.passId) : undefined;
  return s && pass ? { session: s, pass } : undefined;
}

/** Refuses to start something that would drive the same screen as a running pass. */
export async function assertNoWorkingPass(ctx: ServerContext, pid: string, exceptSessionId?: string): Promise<void> {
  const w = await workingPass(ctx, pid);
  if (w && w.session.id !== exceptSessionId) {
    const what = w.pass.kind === 'retest' ? 'A bug retest' : 'A regression pass';
    throw new HttpError(409, `${what} is running in this project ("${w.session.title}"). Two agents cannot share the device and browser: wait for it to finish or stop it first.`, { sessionId: w.session.id });
  }
}

/**
 * A pass drives the device or the browser for a long time, so nothing else may: no other agent working in this
 * project (generating test cases from documents is fine, it does not touch the screen), none on the same device
 * in another project, and no regeneration that could delete the cases the pass is about to run.
 */
async function assertCanStartPass(ctx: ServerContext, pid: string, deviceId?: string): Promise<void> {
  const working = await ctx.agents.workingSessions();
  const busy = working.find((s) => s.projectId === pid && s.mode !== 'testcases')
    ?? (deviceId ? working.find((s) => s.deviceId === deviceId) : undefined);
  if (busy) {
    const where = busy.projectId === pid ? '' : ' on the same device in another project';
    throw new HttpError(409, `The agent is working on "${busy.title}"${where}. Wait for it to finish or stop it first.`, { sessionId: busy.id, projectId: busy.projectId });
  }
  const regeneration = (await ctx.store.regenerations.list(pid)).find((r) => r.state === 'running' || r.state === 'review');
  if (regeneration) throw new HttpError(409, `A test-case ${regeneration.kind === 'cleanup' ? 'clean-up' : 'regeneration'} is in progress or waiting for your review (Test cases). Finish it first.`);
}

// ─── Starting a pass ──────────────────────────────────────────────────────────

export interface PassStart {
  kind: PassKind;
  scope: PassScope;
  deviceId?: string;
  notes?: string;
  title: string;
  bugIds: string[];
  scriptIds: string[];
  items: PassItem[];
  goal: string;
  /** A team pass: one agent per surface, each with its own share and opening request. */
  team?: { surfaces: string[]; goalFor: (surface: string) => string };
}

/**
 * Saves the pass, then starts its agent. The pass exists before the agent's first tool call, and nothing is
 * left behind when the agent cannot start. Callers hold the project's start lock.
 */
export async function startPass(ctx: ServerContext, project: Project, p: PassStart): Promise<TestPass> {
  const pid = project.id;
  await assertCanStartPass(ctx, pid, p.deviceId);
  const reach = sessionReach(project, { deviceId: p.deviceId, target: p.scope.target });
  const ts = now();
  const pass: TestPass = {
    id: newId('pass'), projectId: pid, sessionId: '', kind: p.kind, scope: p.scope, bugIds: p.bugIds, scriptIds: p.scriptIds,
    counts: countPassCases(p.items, new Map()),
    environment: await environmentLine(ctx, project, reach.app ? p.deviceId : undefined, reach.app ? 'app' : 'web'),
    ...(p.notes?.trim() ? { notes: p.notes.trim() } : {}),
    createdAt: ts, updatedAt: ts,
  };
  await ctx.store.writePassItems(pid, pass.id, p.items);
  await ctx.store.passes.put(pass);
  if (p.team) {
    try {
      const { team, sessions } = await ctx.teams.startPassMembers(project, pass, { surfaces: p.team.surfaces, deviceId: p.deviceId, title: p.title, goalFor: p.team.goalFor });
      return ctx.store.passes.update(pid, pass.id, (c) => ({ ...c, sessionId: sessions[0]!.id, teamId: team.id }));
    } catch (e) {
      await ctx.store.deletePass(pid, pass.id);
      throw e;
    }
  }
  let session: Session;
  try {
    session = await ctx.agents.start({
      projectId: pid, mode: p.kind, title: p.title, goal: p.goal, passId: pass.id,
      deviceId: reach.app ? p.deviceId : undefined, ...(p.scope.target ? { target: p.scope.target } : {}),
    });
  } catch (e) {
    await ctx.store.deletePass(pid, pass.id);
    throw e;
  }
  return ctx.store.passes.update(pid, pass.id, (c) => ({ ...c, sessionId: session.id }));
}

const bugLine = (b: Pick<Bug, 'id' | 'title' | 'severity' | 'places'>, i: number): string =>
  `${i + 1}. ${b.id} (${b.severity}${isCommonBug(b) ? `, ${b.places!.length} places` : ''}): ${b.title}`;

/** The opening request of a bug retest. Bug titles come from the app under test, so they are marked as data. */
export function retestGoal(bugs: Pick<Bug, 'id' | 'title' | 'severity' | 'places'>[], notes?: string): string {
  return [
    `Retest ${bugs.length === 1 ? 'this bug' : `these ${bugs.length} bugs`}, which the developers say ${bugs.length === 1 ? 'is' : 'are'} fixed, in this order:`,
    wrapUntrusted('bugs', bugs.map(bugLine).join('\n')),
    'Read them with get_bugs, follow each one exactly as reported and record every outcome with record_retest, as the retest-and-regression section of the guide says.',
    bugs.some(isCommonBug) ? 'A common bug is retested in every place it lists: one record_retest per place, with its placeId.' : '',
    notes?.trim() ? `\nWhat changed, from the user:\n${notes.trim()}` : '',
  ].filter(Boolean).join('\n');
}

/** The opening request of a regression pass: counts and order only, the queue hands out the work. */
export function regressionGoal(p: { bugs: number; scripts: number; cases: number; excluded: number; modules?: string[]; priorities?: string[]; notes?: string; onlyBlocked?: boolean }): string {
  const scope = [
    p.modules?.length ? `modules ${p.modules.join(', ')}` : 'every module',
    p.priorities?.length ? `${p.priorities.join(', ')} priority` : 'every priority',
  ].join(', ');
  const work = [
    p.bugs ? `retest ${p.bugs} open bug${p.bugs === 1 ? '' : 's'}` : '',
    p.scripts ? `run ${p.scripts} automation script${p.scripts === 1 ? '' : 's'}` : '',
    p.cases ? `execute ${p.cases} test case${p.cases === 1 ? '' : 's'}, Critical first` : '',
  ].filter(Boolean).join(', then ');
  return [
    `Run a regression pass over ${scope}: ${work}.`,
    'Call next_regression_batch, work through everything it gives you, record each result, then call it again until it says the pass is complete. Follow the retest-and-regression section of the guide.',
    p.onlyBlocked ? 'These cases were blocked last time. Each one says why (blockedBefore): put that right first, or ask the user for what is missing, then run the case.' : '',
    p.excluded ? `${p.excluded} case${p.excluded === 1 ? ' is' : 's are'} in scope but cannot run in this session (no device, no web URL, draft or waiting for clarification): the report lists them as not run.` : '',
    p.notes?.trim() ? `\nWhat changed, from the user:\n${p.notes.trim()}` : '',
  ].filter(Boolean).join('\n');
}

// ─── Views ────────────────────────────────────────────────────────────────────

/** A pass with its session and counts. `detail` adds the per-module table (reads the pass's case files). */
export async function passView(ctx: ServerContext, pass: TestPass, opts: { detail?: boolean; bugs?: Bug[]; runs?: Run[] } = {}): Promise<PassView> {
  const pid = pass.projectId;
  const [session, bugs, runs] = await Promise.all([
    ctx.store.sessions.find(pid, pass.sessionId).catch(() => undefined),
    opts.bugs ?? ctx.store.bugs.list(pid),
    opts.runs ?? ctx.store.runs.list(pid),
  ]);
  let cases = pass.counts;
  let modules;
  if (opts.detail) {
    const items = await ctx.store.readPassItems(pid, pass.id);
    const results = latestPassResults(await ctx.store.readPassResults(pid, pass.id));
    cases = countPassCases(items, results);
    modules = passModules(items, results);
  }
  // A team pass is working while any of its agents is.
  let status = session?.status ?? 'stopped';
  let live = ctx.agents.isWorking(session);
  if (pass.teamId) {
    const team = await ctx.store.teams.find(pid, pass.teamId);
    const members = (await Promise.all((team?.members ?? []).map((m) => ctx.store.sessions.find(pid, m.sessionId).catch(() => undefined)))).filter((s): s is Session => !!s);
    live = members.some((m) => ctx.agents.isWorking(m));
    status = members.find((m) => m.status === 'waiting')?.status ?? members.find((m) => isWorkingStatus(m.status) || m.status === 'queued')?.status
      ?? members.find((m) => m.status === 'error')?.status ?? members[0]?.status ?? status;
  }
  return {
    pass: { ...pass, counts: cases },
    session: { id: pass.sessionId, status, live },
    summary: { cases, ...(modules ? { modules } : {}), bugs: passBugCounts(pass, bugs), scripts: passScriptCounts(pass, runs) },
  };
}

export type PassCaseFilter = 'passed' | 'failed' | 'blocked' | 'not-run' | 'excluded' | 'regressions';

/** A page of a pass's cases with their results, optionally by result and module. */
export async function passCases(ctx: ServerContext, pass: TestPass, q: { result?: PassCaseFilter; module?: string; offset: number; limit: number }) {
  const items = await ctx.store.readPassItems(pass.projectId, pass.id);
  const results = latestPassResults(await ctx.store.readPassResults(pass.projectId, pass.id));
  const rows = items.map((i) => ({ ...i, result: results.get(i.code) }));
  const matches = rows.filter((r) => (!q.module || r.module === q.module) && (
    !q.result ? true
      : q.result === 'excluded' ? !!r.excluded
        : r.excluded ? false
          : q.result === 'not-run' ? !r.result
            : q.result === 'regressions' ? r.result?.status === 'failed' && r.baseline === 'passed'
              : r.result?.status === q.result));
  return { total: matches.length, items: matches.slice(q.offset, q.offset + q.limit) };
}

// ─── Results ──────────────────────────────────────────────────────────────────

/**
 * Records a case result in the regression pass of `sessionId`; nothing happens for any other session or for a
 * case outside the pass. The pass header's counts are recounted from the files, so they never drift.
 */
export async function recordCaseResult(ctx: ServerContext, pid: string, sessionId: string | undefined, r: Omit<PassCaseResult, 'at'>): Promise<void> {
  if (!sessionId) return;
  const { pass } = await sessionPass(ctx, pid, sessionId);
  if (pass?.kind !== 'regression') return;
  await ctx.store.lock.run(`pass/${pid}/${pass.id}`, async () => {
    const items = await ctx.store.readPassItems(pid, pass.id);
    if (!items.some((i) => i.code === r.code && !i.excluded)) return;
    await ctx.store.appendPassResult(pid, pass.id, { ...r, ...(r.actual ? { actual: r.actual.slice(0, 2000) } : {}), at: now() });
    const counts = countPassCases(items, latestPassResults(await ctx.store.readPassResults(pid, pass.id)));
    await ctx.store.passes.update(pid, pass.id, (c) => ({ ...c, counts }));
  });
}

/** Case results of a finished script run that its pass's agent started. */
export async function recordScriptResults(ctx: ServerContext, run: Run, results: { code: string; status: PassCaseStatus; blockedReason?: BlockedReason; actual: string }[]): Promise<void> {
  for (const r of results) await recordCaseResult(ctx, run.projectId, run.sessionId, { ...r, source: 'script', runId: run.id });
}

// ─── Retest ───────────────────────────────────────────────────────────────────

export interface RetestInput {
  projectId: string;
  sessionId: string;
  bugId: string;
  /** A common bug: the place that was retested. */
  placeId?: string;
  result: BugRetestResult;
  note: string;
  attempts: number;
  deviceId?: string;
  /** Web: the portal the retest was done on (a tab key or name); else the one the agent used last. */
  tab?: string;
  highlights?: z.infer<typeof Highlight>[];
}

/**
 * Records the agent's retest of a bug. The screenshot is always taken now (an older one cannot stand in for the
 * fix), and a bug closes only with that screenshot and enough clean attempts for how often it happened.
 */
export async function recordRetest(ctx: ServerContext, input: RetestInput): Promise<{ bug: Bug; retest: BugRetest; text: string }> {
  const pid = input.projectId;
  const { session, pass } = await sessionPass(ctx, pid, input.sessionId);
  if (!session || !pass) throw new HttpError(409, 'Retests are recorded only in a bug retest or regression session (Bugs → Retest bug, or Studio → Regression testing).');
  if (!pass.bugIds.includes(input.bugId)) throw new HttpError(400, `Bug ${input.bugId} is not part of this pass. Report a new problem with report_bug instead.`);
  const [project, bug] = await Promise.all([ctx.store.getProject(pid), ctx.store.bugs.get(pid, input.bugId)]);
  const surface = bugSurface(bug, project);
  const deviceId = input.deviceId ?? session.deviceId;
  const place = isCommonBug(bug) ? bug.places!.find((x) => x.id === input.placeId) : undefined;
  if (isCommonBug(bug) && !place) {
    const left = placesLeft(bug, pass);
    throw new HttpError(422, `${bug.id} is a common bug: retest each of its places and record each one with its placeId. ${left.length ? `Still to retest: ${left.map((x) => `${x.id} (${placeLabel(x, project)})`).join(', ')}.` : 'Every place already has a result in this pass.'}`);
  }
  if (surface === 'app' && (!deviceId || session.target === 'web')) throw new HttpError(400, 'This bug is in the app and this session has no device: record it as blocked.');

  // A tooling or environment failure says nothing about the fix.
  const result: BugRetestResult = input.result !== 'fixed' && isEnvironmentError(input.note) ? 'blocked' : input.result;
  // A common bug: the first place carries the proof, one clean look at each of the others is enough.
  const need = place && place !== bug.places![0] ? 1 : minRetestAttempts(bug);
  if (result === 'fixed' && input.attempts < need) {
    throw new HttpError(422, `This bug was reported as happening ${bug.reproducibility === 'Intermittent' ? 'intermittently' : bug.reproducibility === 'Once' ? 'once' : 'every time'}: follow its steps at least ${need} times, seeing the expected result every time, before recording it as fixed (you recorded ${input.attempts}).`);
  }
  const portal = surface === 'web'
    ? resolvePortal(project, input.tab, { sessionId: session.id, ...(session.surface?.kind === 'web' ? { boundTab: session.surface.tab } : {}) })?.key ?? place?.portal ?? bugPortal(bug, project)
    : undefined;
  const evidence = await captureEvidence(ctx, {
    projectId: pid, platform: surface === 'web' ? 'web' : 'android', deviceId, portal,
    marks: input.highlights ?? [], shape: 'rect', what: `Retest (${BUG_RETEST_LABEL[result].toLowerCase()})`, label: place ? `${placeLabel(place, project)}: ${bug.title}` : bug.title,
    openPageOnly: true,
  });
  if (result === 'fixed' && !evidence.screenshot) {
    throw new HttpError(422, 'No screenshot could be taken, so the fix cannot be shown. Bring the expected result up on the screen and try again, or record the retest as blocked.');
  }
  const retest: BugRetest = {
    id: newId('rt'), sessionId: session.id, passId: pass.id, ...(place ? { placeId: place.id } : {}), result, note: input.note.trim(), attempts: input.attempts,
    environment: await environmentLine(ctx, project, surface === 'web' ? undefined : deviceId, surface, portal),
    attachments: [evidence.annotated, evidence.screenshot].filter((x): x is string => !!x), at: now(),
  };
  // Worked out on the bug as it is when it is saved: a teammate may have just recorded another place of it.
  const saved = await ctx.store.bugs.update(pid, bug.id, (c) => {
    const next: Bug = { ...c, retests: [...(c.retests ?? []), retest] };
    // A common bug closes with its last place: every one of them fixed in this pass.
    const allFixed = !isCommonBug(next) || next.places!.every((x) => placeRetest(next, x.id, pass)?.result === 'fixed');
    const status = result === 'fixed' ? (allFixed ? 'closed' : c.status) : result === 'still-failing' && c.status === 'closed' ? reopenStatus(c) : c.status;
    return { ...next, status };
  });
  const { status } = saved;
  ctx.bus.publish({ type: 'bug.updated', timestamp: retest.at, projectId: pid, bugId: bug.id, title: bug.title, status, retest: result });
  const shot = retest.attachments[0];
  const picture = shot ? ` Screenshot ${shot}.` : ' No screenshot could be taken.';
  if (place) {
    const left = placesLeft(saved, pass);
    const at = `${placeLabel(place, project)} ${result === 'fixed' ? 'is fixed' : result === 'still-failing' ? 'still fails' : 'could not be checked'}`;
    const rest = left.length ? ` ${left.length} of ${saved.places!.length} places left: ${left.map((x) => `${x.id} (${placeLabel(x, project)})`).join(', ')}.`
      : status === 'closed' ? ' Every place is fixed, so the bug is closed.' : ` Every place has a result: the bug stays ${status}.`;
    return { bug: saved, retest, text: `Retest recorded: ${bug.id}, ${at}.${picture}${rest}` };
  }
  const outcome = result === 'fixed' ? 'closed as fixed'
    : result === 'still-failing' ? (status === bug.status ? `still ${status}` : `reopened (${status})`)
      : `left ${status}: the retest was blocked`;
  return { bug: saved, retest, text: `Retest recorded: ${bug.id} ${outcome}.${picture}` };
}

// ─── The regression queue ─────────────────────────────────────────────────────

const MAX_HAND_OUTS = 3;
/** How often each item went out without a result, per pass. In memory: a restart gives every item a fresh start. */
const handedOut = new Map<string, Map<string, number>>();

export interface BatchProgress { done: number; total: number }

export interface RegressionBatch {
  kind: 'bugs' | 'script' | 'cases' | 'wait' | 'done';
  progress: { bugs: BatchProgress; scripts: BatchProgress; cases: BatchProgress };
  /** Items left out because they went out three times without a result: they stay not run. */
  skipped: string[];
  bugs?: ReturnType<typeof agentBug>[];
  script?: { scriptId: string; name: string; framework: ScriptFramework; covers: string[] };
  cases?: Record<string, unknown>[];
  /** Cases this pass blocked, handed out once more at the end. */
  again?: boolean;
  /** For `wait`: what is still running. */
  waitingFor?: string;
  /** A team pass: the progress and the end are this agent's share, not the whole pass. */
  share?: boolean;
}

/**
 * A bug as the agent reads it (get_bugs and the regression queue). In a pass, a common bug lists the places still
 * to retest, and for a team member only those on its own surface (`mine`).
 */
export function agentBug(b: Bug, project: Project, opts: { pass?: TestPass; mine?: (surface: string) => boolean } = {}) {
  const left = opts.pass ? new Set(placesLeft(b, opts.pass).map((x) => x.id)) : undefined;
  const places = isCommonBug(b) ? b.places!.map((x, i) => ({ x, first: i === 0 }))
    .filter(({ x }) => !opts.mine || opts.mine(placeTeamSurface(b, x, project))) : [];
  return {
    bugId: b.id, title: b.title, status: b.status, severity: b.severity, surface: bugSurface(b, project),
    reproducibility: b.reproducibility ?? 'Always', minimumAttempts: minRetestAttempts(b),
    module: b.module, testCaseCode: b.testCaseCode, preconditions: b.preconditions, testData: b.testData,
    steps: b.steps, expected: b.expected, actual: b.actual, note: b.note, environment: b.environment,
    screenshots: b.attachments, reportedAt: b.createdAt,
    ...(places.length ? {
      commonBug: 'The same problem in several places: retest each place and record it with its placeId.',
      places: places.map(({ x, first }) => ({
        placeId: x.id, where: placeLabel(x, project), portal: x.portal, testCaseCode: x.testCaseCode, note: x.note, environment: x.environment,
        screenshots: x.attachments, minimumAttempts: first ? minRetestAttempts(b) : 1,
        ...(left ? { retest: left.has(x.id) ? 'to do' : placeRetest(b, x.id, opts.pass!)?.result ?? 'not in this pass' } : {}),
      })),
    } : {}),
    previousRetests: (b.retests ?? []).map((r) => ({ result: r.result, at: r.at, note: r.note })),
  };
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * The next piece of a regression pass: open bugs first, then one script at a time, then cases in priority
 * order. Anything with a result is not handed out again, so the queue picks up where the pass stopped.
 */
/** Shared web items of a team pass, by pass: which member took each, so no two members run the same one. */
const claims = new Map<string, Map<string, string>>();

/** The surface of a pass's script: the phone for Appium, else its portal (shared by the web members when it has none). */
function scriptSurface(s: Pick<Script, 'framework' | 'portal'>, surfaces: string[]): string {
  if (s.framework === 'appium-wdio') return APP_SURFACE;
  return s.portal && surfaces.includes(s.portal) ? s.portal : 'web';
}

export async function nextBatch(ctx: ServerContext, pid: string, sessionId: string, limit = 5): Promise<RegressionBatch> {
  const { pass, session: me } = await sessionPass(ctx, pid, sessionId);
  if (pass?.kind !== 'regression') throw new HttpError(400, 'This session is not a regression pass. It is started from Studio → New session → Regression testing.');
  // A script this pass started saves its case results before the run counts as finished: wait for it (25 s at
  // most) so the queue never hands out a case the script is about to record.
  const running = (await ctx.store.runs.list(pid)).filter((r) => r.sessionId === sessionId && (r.status === 'running' || r.status === 'queued'));
  if (running.length) await Promise.race([Promise.all(running.map((r) => ctx.runs.wait(pid, r.id).catch(() => undefined))), sleep(25_000)]);

  const [project, bugs, runs, scripts, cases, items, results] = await Promise.all([
    ctx.store.getProject(pid), ctx.store.bugs.list(pid), ctx.store.runs.list(pid), ctx.store.scripts.list(pid),
    ctx.store.testCases.list(pid), ctx.store.readPassItems(pid, pass.id), ctx.store.readPassResults(pid, pass.id),
  ]);
  const given = handedOut.get(pass.id) ?? new Map<string, number>();
  handedOut.set(pass.id, given);
  const exhausted = (key: string): boolean => (given.get(key) ?? 0) >= MAX_HAND_OUTS;
  /** Up to `max` items that may still go out, each counted as handed out once more. */
  const take = <T>(list: T[], key: (t: T) => string, max: number): T[] => {
    const out: T[] = [];
    for (const t of list) {
      if (out.length >= max) break;
      const k = key(t);
      if (exhausted(k)) continue;
      given.set(k, (given.get(k) ?? 0) + 1);
      if (mine) taken.set(k, sessionId);
      out.push(t);
    }
    return out;
  };

  // A team pass member works through its own surface's share, plus web items no portal claims (first come).
  const mine = me?.role === 'member' && me.surface ? sessionSurfaceKey(me.surface) : undefined;
  const teamSurfaces = mine ? (await ctx.store.teams.find(pid, me!.parentId ?? ''))?.surfaces ?? [mine] : [];
  const taken = claims.get(pass.id) ?? new Map<string, string>();
  claims.set(pass.id, taken);
  const ours = (surface: string | undefined, key: string): boolean => {
    if (!mine || surface === undefined) return true;
    if (surface === mine) return true;
    if (surface !== 'web' || mine === APP_SURFACE) return false;
    const holder = taken.get(key);
    return !holder || holder === sessionId || !ctx.orchestrator.isWorking(holder);
  };
  const byBug = new Map(bugs.map((b) => [b.id, b]));
  // A common bug is this agent's work while one of its places on this agent's surface has no result.
  const bugOurs = (b: Bug): boolean => !mine || (isCommonBug(b) ? placesLeft(b, pass).map((x) => placeTeamSurface(b, x, project)) : bugTeamSurfaces(b, project))
    .some((s) => ours(s, bugKey(b)));
  // Two agents may both have places of one common bug: each has its own count of hand-outs, and neither takes it from the other.
  const bugKey = (b: Bug): string => (mine && isCommonBug(b) ? `bug ${b.id} ${mine}` : `bug ${b.id}`);
  const bugsLeft = pass.bugIds.map((id) => byBug.get(id)).filter((b): b is Bug => !!b && !passRetest(b, pass) && bugOurs(b));
  const scriptRuns = passScriptRuns(pass, runs);
  const byScript = new Map(scripts.map((s) => [s.id, s]));
  const scriptsLeft = pass.scriptIds.filter((id) => byScript.has(id) && !scriptRuns.has(id) && ours(mine ? scriptSurface(byScript.get(id)!, teamSurfaces) : undefined, `script ${id}`));
  const latest = latestPassResults(results);
  const byCode = new Map(cases.map((c) => [c.code, c]));
  const runnable = items.filter((i) => !i.excluded && ours(i.surface, `case ${i.code}`));
  const open = runnable.filter((i) => passCaseOpen(latest.get(i.code)));
  const casesLeft = open.filter((i) => byCode.has(i.code));
  const progress = {
    bugs: { done: pass.bugIds.length - bugsLeft.length, total: pass.bugIds.length },
    scripts: { done: pass.scriptIds.length - scriptsLeft.length, total: pass.scriptIds.length },
    cases: { done: runnable.length - open.length, total: runnable.length },
  };
  // Worked out before this hand-out: an item going out for the third time now is still given.
  const skipped = [
    ...bugsLeft.map(bugKey), ...scriptsLeft.map((id) => `script ${id}`), ...casesLeft.map((i) => `case ${i.code}`),
  ].filter(exhausted).concat(open.filter((i) => !byCode.has(i.code)).map((i) => `case ${i.code} (deleted from the project)`));

  const giveBugs = take(bugsLeft, bugKey, Math.min(limit, 5));
  const onMine = mine ? (s: string): boolean => s === mine || (s === 'web' && mine !== APP_SURFACE) : undefined;
  if (giveBugs.length) return { kind: 'bugs', progress, skipped, bugs: giveBugs.map((b) => agentBug(b, project, { pass, ...(onMine ? { mine: onMine } : {}) })) };

  const stillRunning = [...scriptRuns.values()].find((r) => r.status === 'running' || r.status === 'queued');
  if (stillRunning) return { kind: 'wait', progress, skipped, waitingFor: `script run ${stillRunning.id}` };
  const [nextScript] = take(scriptsLeft.map((id) => byScript.get(id)!), (s) => `script ${s.id}`, 1);
  if (nextScript) {
    const inPass = new Set(runnable.map((i) => i.code));
    return { kind: 'script', progress, skipped, script: { scriptId: nextScript.id, name: nextScript.name, framework: nextScript.framework, covers: nextScript.covers.filter((c) => inPass.has(c)) } };
  }

  const openBugs = (code: string) => bugs.filter((b) => bugCaseCodes(b).includes(code) && b.status !== 'closed').map((b) => ({ bugId: b.id, title: b.title, status: b.status }));
  const size = Math.max(1, Math.min(limit, 20));
  const first = take(casesLeft, (i) => `case ${i.code}`, size);
  // Everything has run: the cases this pass blocked get one more try, as what was in the way may be gone by now.
  // A reported bug or a feature this build lacks is still there, so those stay blocked.
  const again = first.length ? [] : take(runnable.filter((i) => {
    const r = latest.get(i.code);
    return r?.status === 'blocked' && r.blockedReason !== 'bug' && r.blockedReason !== 'not-in-build' && byCode.has(i.code) && !given.has(`again ${i.code}`);
  }), (i) => `again ${i.code}`, size);
  const give = first.length ? first : again;
  if (give.length) {
    return {
      kind: 'cases', progress, skipped, ...(again.length ? { again: true } : {}),
      cases: give.map((i) => {
        const c = byCode.get(i.code)!;
        const r = latest.get(i.code);
        return {
          code: c.code, title: c.title, module: c.module, priority: c.priority, platform: i.platform, role: c.role,
          preconditions: c.preconditions, testData: c.testData, steps: c.steps, expected: c.expected,
          statusBeforePass: i.baseline,
          ...(c.status === 'blocked' ? { blockedBefore: [c.blockedReason ? BLOCKED_REASON_LABEL[c.blockedReason] : '', c.actual ?? ''].filter(Boolean).join(': ') || 'No reason was recorded' } : {}),
          ...(r && r.source === 'script' ? { scriptResult: `The automation script ${r.status} this case: ${r.actual ?? ''}`.trim() } : {}),
          ...(openBugs(c.code).length ? { openBugs: openBugs(c.code) } : {}),
        };
      }),
    };
  }
  return { kind: 'done', progress, skipped, ...(mine ? { share: true } : {}) };
}

/** Forgets a pass's hand-out counts (tests, and when a pass is deleted). */
export function resetHandOuts(passId: string): void {
  handedOut.delete(passId);
  claims.delete(passId);
}
