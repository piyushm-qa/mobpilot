import { z } from 'zod';
import {
  LIMITS, TESTCASE_OPTIONAL_TEXT, TEST_CASE_TYPES, TEST_DEPTHS, approvedMatch, invalidatesResult, isCommonBug, resolveWebTab, sameCase, bugCaseCodes,
  type AgentQuestion, type CasePlan, type CasePlatform, type CleanupItem, type ProjectModule, type Session, type SessionMode, type TestCase, type TestDepth,
} from '@mobpilot/shared';
import { newId, now } from '@mobpilot/store';
import type { ServerContext } from '../context';
import { HttpError } from '../util';

// ─── Saving test cases ────────────────────────────────────────────────────────

const PRIORITY = z.enum(['Critical', 'High', 'Medium', 'Low']);
const TC_TYPE = z.enum(TEST_CASE_TYPES);
const CASE_PLATFORM = z.enum(['app', 'web', 'both']);
/** How many test cases to write. */
export const Depth = z.enum(TEST_DEPTHS as [TestDepth, ...TestDepth[]]);

export const TestCaseInput = z.object({
  code: z.string().trim().regex(/^TC_[A-Z0-9]+_\d{2,4}$/, 'format TC_<MODULE>_<NNN>').optional(),
  title: z.string().trim().min(1).max(LIMITS.title),
  module: z.string().trim().max(60).optional(),
  type: TC_TYPE.default('Functional'),
  priority: PRIORITY.default('Medium'),
  preconditions: z.string().max(LIMITS.longText).default(''),
  testData: z.string().max(LIMITS.longText).optional(),
  steps: z.array(z.string().max(LIMITS.step)).min(1).max(LIMITS.steps),
  expected: z.string().trim().min(1).max(LIMITS.longText),
  /** No default: on an update a missing status means "keep it" (see the batch route). New cases start pending. */
  status: z.enum(['draft', 'pending', 'passed', 'failed', 'blocked']).optional(),
  actual: z.string().max(LIMITS.longText).optional(),
  /** About the module, not the case: recorded on the project the first time (see `recordModules`). */
  moduleName: z.string().trim().max(80).optional(),
  /** Recorded as the module's platform the first time; kept on the case only when it differs from its module. */
  platform: CASE_PLATFORM.optional(),
  /** The web portal (tab key) it runs on: recorded on the module the first time, kept on the case only when it differs. */
  portal: z.string().trim().max(80).optional(),
  submodule: z.string().trim().max(80).optional(),
  role: z.string().trim().max(60).optional(),
  phase: z.string().trim().max(40).optional(),
  release: z.string().trim().max(40).optional(),
  sowRef: z.string().trim().max(120).optional(),
  basis: z.enum(['sow', 'recommendation', 'clarification']).optional(),
  notes: z.string().max(LIMITS.longText).optional(),
});

/** Empty optional text clears the field instead of storing "". */
export function dropEmpty<T extends Partial<TestCase>>(c: T): T {
  const out = { ...c };
  for (const k of TESTCASE_OPTIONAL_TEXT) if (out[k] === '') delete out[k];
  return out;
}

/**
 * Names and platforms the agent gave while saving cases. Only fills what is still unset, so a name
 * or platform the user chose is never overwritten by a later batch.
 */
export function recordModules(current: Record<string, ProjectModule> | undefined, given: { module: string; moduleName?: string; platform?: CasePlatform; portal?: string }[]): Record<string, ProjectModule> | null {
  const next: Record<string, ProjectModule> = { ...(current ?? {}) };
  let changed = false;
  for (const g of given) {
    const cur = next[g.module] ?? {};
    const name = cur.name || g.moduleName || undefined;
    const platform = cur.platform ?? g.platform;
    const portal = cur.portal ?? g.portal;
    if (name !== cur.name || platform !== cur.platform || portal !== cur.portal) {
      next[g.module] = { ...(name ? { name } : {}), ...(platform ? { platform } : {}), ...(portal ? { portal } : {}) };
      changed = true;
    }
  }
  return changed ? next : null;
}

/** Allocates the next TC code for a module given existing cases. */
export function nextCode(existing: TestCase[], module: string): string {
  const mod = (module || 'GEN').toUpperCase().replace(/[^A-Z0-9]/g, '') || 'GEN';
  const re = new RegExp(`^TC_${mod}_(\\d+)$`);
  const max = existing.reduce((m, c) => Math.max(m, Number(re.exec(c.code)?.[1] ?? 0)), 0);
  return `TC_${mod}_${String(max + 1).padStart(3, '0')}`;
}

type CaseInput = z.infer<typeof TestCaseInput>;

/** One writer at a time per project: agents of a team run save cases at once, and each new case takes the next free code. */
const casesLock = (pid: string): string => `testcases/${pid}`;

/** Saves test cases (the user's, or the agent's once they are checked). A code that exists updates that case. */
export const saveCases = (ctx: ServerContext, pid: string, cases: CaseInput[], sessionId?: string): Promise<TestCase[]> =>
  ctx.store.lock.run(casesLock(pid), () => writeCases(ctx, pid, cases, sessionId));

async function writeCases(ctx: ServerContext, pid: string, cases: CaseInput[], sessionId?: string): Promise<TestCase[]> {
  const { store } = ctx;
  const project = await store.getProject(pid);
  const existing = await store.testCases.list(pid);
  const out: TestCase[] = [];
  const moduleOf = (c: { module?: string }): string => c.module || project.module || 'GEN';
  // A portal by key or name; one the project doesn't have is dropped.
  const portalOf = (v?: string): string | undefined => (v ? resolveWebTab(project, v)?.key : undefined);
  // Module names, platforms and portals first, so each case can tell whether its own differ from its module's.
  const modules = recordModules(project.modules, cases.filter((c) => c.moduleName || c.platform || portalOf(c.portal)).map((c) => ({ module: moduleOf(c), moduleName: c.moduleName, platform: c.platform, portal: portalOf(c.portal) })));
  if (modules) await store.updateProject(pid, { modules });
  const moduleSet = modules ?? project.modules;
  for (const { moduleName: _n, platform, portal: rawPortal, ...raw } of cases) {
    const c = dropEmpty(raw);
    const module = moduleOf(c);
    const own = moduleSet?.[module]?.platform ?? (project.platform === 'web' ? 'web' : undefined);
    // A case keeps a platform only when it runs somewhere else than its module (a global or cross-surface case).
    const portal = portalOf(rawPortal);
    const casePortalField = portal && portal !== moduleSet?.[module]?.portal ? { portal } : {};
    const casePlatformField = { ...(platform && platform !== own ? { platform } : {}), ...casePortalField };
    const dup = c.code ? existing.find((e) => e.code === c.code) : undefined;
    if (dup) {
      out.push(await store.testCases.update(pid, dup.id, (cur) => {
        const { platform: _old, portal: _oldPortal, blockedReason, ...base } = cur;
        const next: TestCase = {
          ...base,
          ...(platform ? { ...(casePlatformField.platform ? { platform: casePlatformField.platform } : {}) } : cur.platform ? { platform: cur.platform } : {}),
          ...(rawPortal ? casePortalField : cur.portal ? { portal: cur.portal } : {}),
          ...c, code: cur.code, module,
        };
        // New steps or expectations: the earlier pass/fail was for the old case, so it has to be run again.
        if (!c.status && invalidatesResult(cur, next)) return { ...next, status: 'pending', actual: c.actual };
        const status = c.status ?? cur.status;
        return { ...next, status, ...(status === 'blocked' && blockedReason ? { blockedReason } : {}) };
      }));
      continue;
    }
    const ts = now();
    const tc: TestCase = { ...c, ...casePlatformField, status: c.status ?? 'pending', id: newId('tc'), projectId: pid, sessionId, module, code: c.code ?? nextCode(existing, module), createdAt: ts, updatedAt: ts };
    existing.push(tc);
    out.push(await store.testCases.put(tc));
  }
  ctx.bus.publish({ type: 'testcases.changed', timestamp: now(), projectId: pid });
  return out;
}

// ─── The agent's cases: the user approves the titles first ────────────────────

/** Sessions that write whole sets of cases: there the user sees the titles before anything is saved. */
const TITLES_FIRST = new Set<SessionMode>(['kickoff', 'explore', 'testcases', 'regenerate']);

/** The approved list of a session; the agents of a team run share one. */
const listId = (s: Pick<Session, 'id' | 'parentId' | 'role'>): string => (s.role && s.parentId ? s.parentId : s.id);

export const ProposalInput = z.object({
  projectId: z.string(),
  sessionId: z.string(),
  cases: z.array(z.object({
    title: z.string().trim().min(1).max(LIMITS.title),
    module: z.string().trim().min(1).max(60),
    moduleName: z.string().trim().max(80).optional(),
    type: z.enum(TEST_CASE_TYPES).optional(),
    priority: z.enum(['Critical', 'High', 'Medium', 'Low']).optional(),
    platform: z.enum(['app', 'web', 'both']).optional(),
    covers: z.string().trim().max(200).optional(),
  })).min(1).max(500),
  leftOut: z.array(z.object({ what: z.string().trim().min(1).max(300), why: z.string().trim().max(300).default('') })).max(100).default([]),
  note: z.string().max(8000).optional(),
});

/** The card the user approves: every title, with the ones a saved case or an earlier title already covers marked. */
export async function caseProposal(ctx: ServerContext, b: z.infer<typeof ProposalInput>): Promise<CasePlan> {
  const session = await ctx.store.sessions.get(b.projectId, b.sessionId);
  const [saved, list] = await Promise.all([ctx.store.testCases.list(b.projectId), ctx.store.approvedCases.find(b.projectId, listId(session))]);
  const waiting = (list?.cases ?? []).filter((c) => !c.code);
  const before: { title: string; module: string; platform?: CasePlatform; note: string }[] = [];
  const cases = b.cases.map((c, i) => {
    const dup = sameCase(c, saved)?.code ?? (sameCase(c, waiting) ? 'already approved' : undefined) ?? sameCase(c, before)?.note;
    before.push({ title: c.title, module: c.module, ...(c.platform ? { platform: c.platform } : {}), note: `“${c.title}”` });
    return { id: `c${i + 1}`, ...c, ...(dup ? { like: dup } : {}) };
  });
  return { cases, leftOut: b.leftOut, ...(b.note?.trim() ? { note: b.note.trim() } : {}), ...(session.depth ? { depth: session.depth } : {}) };
}

/** Keeps the titles the user approved. Returns how many, 0 when none was left on. */
export async function approveCases(ctx: ServerContext, projectId: string, q: AgentQuestion, removed: string[]): Promise<number> {
  const off = new Set(removed);
  const kept = (q.cases?.cases ?? []).filter((c) => !off.has(c.id));
  if (!kept.length) return 0;
  const id = listId(await ctx.store.sessions.get(projectId, q.sessionId));
  await ctx.store.lock.run(casesLock(projectId), async () => {
    const ts = now();
    const list = await ctx.store.approvedCases.find(projectId, id) ?? { id, projectId, cases: [], createdAt: ts, updatedAt: ts };
    const fresh = kept.filter((c) => !list.cases.some((x) => !x.code && x.module === c.module && x.title.toLowerCase() === c.title.toLowerCase()));
    await ctx.store.approvedCases.put({ ...list, cases: [...list.cases, ...fresh.map(({ title, module }) => ({ title, module }))], updatedAt: ts });
  });
  return kept.length;
}

/** The approved titles still to write, by module; a team run's member sees its own modules. */
export async function casesToWrite(ctx: ServerContext, pid: string, sessionId: string): Promise<Record<string, string[]> | undefined> {
  const session = await ctx.store.sessions.find(pid, sessionId).catch(() => undefined);
  const list = session && await ctx.store.approvedCases.find(pid, listId(session));
  if (!session || !list) return undefined;
  let left = list.cases.filter((c) => !c.code);
  if (session.role === 'member') {
    const mine = new Set((await ctx.store.teams.find(pid, session.parentId!))?.members.find((m) => m.sessionId === sessionId)?.modules?.map((m) => m.toLowerCase()) ?? []);
    const own = left.filter((c) => mine.has(c.module.toLowerCase()));
    if (own.length) left = own;
  }
  if (!left.length) return undefined;
  const out: Record<string, string[]> = {};
  for (const c of left) (out[c.module] ??= []).push(c.title);
  return out;
}

const quoted = (titles: string[], max = 8): string => titles.slice(0, max).map((t) => `"${t}"`).join(', ') + (titles.length > max ? ` and ${titles.length - max} more` : '');

/**
 * Saves the agent's test cases. New ones must be on the list the user approved (in the sessions that write whole
 * sets), and one that only repeats a saved case is not saved again. Updates of saved cases always go through.
 */
export async function saveAgentCases(ctx: ServerContext, pid: string, sessionId: string, cases: CaseInput[]): Promise<{ saved: TestCase[]; text: string }> {
  const session = await ctx.store.sessions.find(pid, sessionId).catch(() => undefined);
  return ctx.store.lock.run(casesLock(pid), async () => {
    const project = await ctx.store.getProject(pid);
    const existing = await ctx.store.testCases.list(pid);
    const codes = new Set(existing.map((c) => c.code));
    const list = session && await ctx.store.approvedCases.find(pid, listId(session));
    if (session && !list && TITLES_FIRST.has(session.mode) && cases.some((c) => !c.code || !codes.has(c.code))) {
      throw new HttpError(422, 'Nothing saved: the user approves the test-case titles first. Call propose_test_cases with every title you want to write, then save the ones they approved.');
    }
    const approved = (list?.cases ?? []).map((c) => ({ ...c }));
    const take: { input: CaseInput; approved?: (typeof approved)[number] }[] = [];
    const refused: string[] = [];
    for (const raw of cases) {
      if (raw.code && codes.has(raw.code)) { take.push({ input: raw }); continue; }
      const c = { ...raw, module: raw.module || project.module || 'GEN' };
      if (session?.mode === 'cleanup') { refused.push(`"${c.title}": a clean-up only merges and removes cases. Give the code of the case you are merging into.`); continue; }
      const match = list ? approvedMatch(c, approved.filter((a) => !a.code)) : undefined;
      if (match) { match.code = 'saving'; take.push({ input: c, approved: match }); continue; }
      const dup = sameCase(c, [...existing, ...take.map((t) => ({ ...t.input, module: t.input.module || project.module || 'GEN', code: t.input.code }))]);
      if (dup) { refused.push(`"${c.title}": the same as ${dup.code ?? `"${dup.title}" in this batch`}. Add what is missing to that case instead of writing a second one.`); continue; }
      if (list) {
        const open = approved.filter((a) => !a.code && a.module === c.module).map((a) => a.title);
        refused.push(`"${c.title}": not on the list the user approved.${open.length ? ` Still to write in ${c.module}: ${quoted(open)}.` : ''}`);
        continue;
      }
      take.push({ input: c });
    }
    const saved = take.length ? await writeCases(ctx, pid, take.map((t) => t.input), sessionId || undefined) : [];
    if (list) {
      take.forEach((t, i) => { if (t.approved) t.approved.code = saved[i]!.code; });
      await ctx.store.approvedCases.put({ ...list, cases: approved, updatedAt: now() });
    }
    const left = approved.filter((a) => !a.code).length;
    const text = [
      saved.length ? `Saved ${saved.length} test case(s): ${saved.map((c) => c.code).join(', ')}` : 'No test case was saved.',
      refused.length ? `Not saved (${refused.length}):\n${refused.map((r) => `- ${r}`).join('\n')}` : '',
      refused.length && list ? 'A case the approved list misses can be proposed with propose_test_cases: collect them and propose them together.' : '',
      list ? (left ? `${left} approved title(s) still to write.` : 'Every approved title is written.') : '',
    ].filter(Boolean).join('\n');
    return { saved, text };
  });
}

// ─── Cleaning up the cases a project has ──────────────────────────────────────

/** The cases nothing may remove: an open bug or an automation script refers to them. */
export async function casesInUse(ctx: ServerContext, pid: string): Promise<Map<string, string>> {
  const [bugs, scripts] = await Promise.all([ctx.store.bugs.list(pid), ctx.store.scripts.list(pid)]);
  const out = new Map<string, string>();
  for (const s of scripts) for (const code of s.covers) out.set(code, `the script ${s.name} covers it`);
  for (const b of bugs) if (b.status !== 'closed') for (const code of bugCaseCodes(b)) out.set(code, isCommonBug(b) ? 'an open common bug refers to it' : 'an open bug refers to it');
  return out;
}

export const CleanupInput = z.object({
  projectId: z.string(),
  sessionId: z.string(),
  remove: z.array(z.object({
    code: z.string().trim().min(1).max(40),
    into: z.string().trim().max(40).optional(),
    reason: z.string().trim().min(1).max(400),
  })).min(1).max(1000),
  note: z.string().max(8000).optional(),
});

/** The clean-up a session belongs to, until the user keeps or restores it. */
async function runningCleanup(ctx: ServerContext, pid: string, sessionId: string) {
  const r = (await ctx.store.regenerations.list(pid)).find((x) => x.kind === 'cleanup' && x.sessionId === sessionId && (x.state === 'running' || x.state === 'review'));
  if (!r) throw new HttpError(409, 'Cases are removed only in a clean-up the user started (Test cases → Clean up).');
  return r;
}

/** The card the user decides on: what the agent suggests to remove, and what has to stay. */
export async function cleanupProposal(ctx: ServerContext, b: z.infer<typeof CleanupInput>): Promise<{ items: CleanupItem[]; total: number; unknown: string[] }> {
  await runningCleanup(ctx, b.projectId, b.sessionId);
  const all = await ctx.store.testCases.list(b.projectId);
  const inUse = await casesInUse(ctx, b.projectId);
  const byCode = new Map(all.map((c) => [c.code, c]));
  const going = new Set(b.remove.map((x) => x.code));
  const items: CleanupItem[] = [];
  const unknown: string[] = [];
  for (const x of b.remove) {
    const c = byCode.get(x.code);
    if (!c) { unknown.push(x.code); continue; }
    if (items.some((i) => i.code === x.code)) continue;
    const into = x.into ? byCode.get(x.into) : undefined;
    // A case merged into one that goes too would be covered by nothing.
    const kept = inUse.get(x.code) ?? (x.into && (!into || going.has(x.into)) ? `${x.into} does not stay` : undefined);
    items.push({ id: `r${items.length + 1}`, code: c.code, title: c.title, module: c.module, reason: x.reason, ...(into ? { into: { code: into.code, title: into.title } } : {}), ...(kept ? { kept } : {}) });
  }
  return { items, total: all.length, unknown };
}

/**
 * Removes the cases the user agreed to; the clean-up keeps a copy of them, for Restore. Returns the codes removed, and
 * the ids of the suggestions that stayed (taken off by the user, or in use by now).
 */
export async function applyCleanup(ctx: ServerContext, pid: string, q: AgentQuestion, off: string[]): Promise<{ removed: string[]; stayed: string[] }> {
  await runningCleanup(ctx, pid, q.sessionId);
  const skip = new Set(off);
  return ctx.store.lock.run(casesLock(pid), async () => {
    const inUse = await casesInUse(ctx, pid);
    const byCode = new Map((await ctx.store.testCases.list(pid)).map((c) => [c.code, c]));
    const removed: string[] = [];
    const stayed: string[] = [];
    for (const i of q.cleanup?.items ?? []) {
      const c = byCode.get(i.code);
      if (i.kept || skip.has(i.id) || inUse.has(i.code)) { stayed.push(i.id); continue; }
      if (!c) continue;
      await ctx.store.testCases.remove(pid, c.id);
      removed.push(i.code);
    }
    if (removed.length) ctx.bus.publish({ type: 'testcases.changed', timestamp: now(), projectId: pid });
    return { removed, stayed };
  });
}
