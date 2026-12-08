import type { FastifyInstance } from 'fastify';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { BUG_CATEGORIES, CASE_BASIS_LABEL, CASE_PLATFORM_LABEL, LIMITS, TESTCASE_OPTIONAL_TEXT, TEST_CASE_TYPES, casePlatform, hasCompanionWeb, invalidatesResult, isEnvironmentError, modulePlatforms, type BugCategory, type CasePlatform, type ProjectModule, type Run, type TestCase } from '@mobpilot/shared';
import { exportAppiumProject } from '@mobpilot/appium-runner';
import { exportPlaywrightProject } from '@mobpilot/web-runner';
import { fileClickUpTask, fileJiraIssue } from '@mobpilot/integrations';
import { newId, now } from '@mobpilot/store';
import { ENV_BUG_REJECTION, createBug } from '../services/bugs';
import { recordCaseResult } from '../services/passes';
import type { ServerContext } from '../context';
import { sendSse } from '../sse';
import { HttpError, parse } from '../util';

const PRIORITY = z.enum(['Critical', 'High', 'Medium', 'Low']);
const TC_TYPE = z.enum(TEST_CASE_TYPES);
const CASE_PLATFORM = z.enum(['app', 'web', 'both']);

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
  submodule: z.string().trim().max(80).optional(),
  role: z.string().trim().max(60).optional(),
  phase: z.string().trim().max(40).optional(),
  release: z.string().trim().max(40).optional(),
  sowRef: z.string().trim().max(120).optional(),
  basis: z.enum(['sow', 'recommendation', 'clarification']).optional(),
  notes: z.string().max(LIMITS.longText).optional(),
});

/** Empty optional text clears the field instead of storing "". */
function dropEmpty<T extends Partial<TestCase>>(c: T): T {
  const out = { ...c };
  for (const k of TESTCASE_OPTIONAL_TEXT) if (out[k] === '') delete out[k];
  return out;
}

// Same codes test cases use (up to 60 characters). Starting with a letter or digit keeps keys like __proto__ out.
const MODULE_CODE = z.string().regex(/^[A-Za-z0-9][\w .&-]{0,59}$/, 'a module code such as WFAUTH');
export const ModulesInput = z.object({
  modules: z.record(MODULE_CODE, z.object({
    name: z.string().trim().max(80).optional(),
    platform: z.enum(['app', 'web', 'both']).nullable().optional(),
  })).refine((m) => Object.keys(m).length <= 300, 'at most 300 modules'),
});

/**
 * Names and platforms the agent gave while saving cases. Only fills what is still unset, so a name
 * or platform the user chose is never overwritten by a later batch.
 */
export function recordModules(current: Record<string, ProjectModule> | undefined, given: { module: string; moduleName?: string; platform?: CasePlatform }[]): Record<string, ProjectModule> | null {
  const next: Record<string, ProjectModule> = { ...(current ?? {}) };
  let changed = false;
  for (const g of given) {
    const cur = next[g.module] ?? {};
    const name = cur.name || g.moduleName || undefined;
    const platform = cur.platform ?? g.platform;
    if (name !== cur.name || platform !== cur.platform) {
      next[g.module] = { ...(name ? { name } : {}), ...(platform ? { platform } : {}) };
      changed = true;
    }
  }
  return changed ? next : null;
}

export const BugInput = z.object({
  title: z.string().trim().min(1).max(LIMITS.title),
  description: z.string().max(LIMITS.longText).optional(),
  category: z.enum(BUG_CATEGORIES as [BugCategory, ...BugCategory[]]).optional(),
  region: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number(), shape: z.enum(['rect', 'circle']), label: z.string().max(80).optional() }).optional(),
  regions: z.array(z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number(), shape: z.enum(['rect', 'circle']), label: z.string().max(80).optional() })).max(5).optional(),
  module: z.string().trim().max(120).optional(),
  note: z.string().max(LIMITS.longText).optional(),
  severity: PRIORITY.default('Medium'),
  priority: PRIORITY.optional(),
  reproducibility: z.enum(['Always', 'Intermittent', 'Once']).optional(),
  preconditions: z.string().max(LIMITS.longText).optional(),
  testData: z.string().max(LIMITS.longText).optional(),
  steps: z.array(z.string().max(LIMITS.step)).max(LIMITS.steps).default([]),
  expected: z.string().max(LIMITS.longText).default(''),
  actual: z.string().max(LIMITS.longText).default(''),
  environment: z.string().max(4000).optional(),
  testCaseCode: z.string().max(40).optional(),
  attachments: z.array(z.string()).max(20).default([]),
  status: z.enum(['open', 'filed', 'closed']).default('open'),
  /** Android projects with a web side: whether the bug is in the app or on the web. */
  surface: z.enum(['app', 'web']).optional(),
});

export const ScriptInput = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1).max(LIMITS.scriptName),
  framework: z.enum(['appium-wdio', 'playwright']),
  files: z.record(z.string().max(500), z.string().max(400_000)).refine((f) => Object.keys(f).length > 0 && Object.keys(f).length <= 60, 'files must have 1–60 entries'),
  entry: z.string().max(500),
  covers: z.array(z.string()).max(200).default([]),
  sessionId: z.string().optional(),
});

/** Allocates the next TC code for a module given existing cases. */
export function nextCode(existing: TestCase[], module: string): string {
  const mod = (module || 'GEN').toUpperCase().replace(/[^A-Z0-9]/g, '') || 'GEN';
  const re = new RegExp(`^TC_${mod}_(\\d+)$`);
  const max = existing.reduce((m, c) => Math.max(m, Number(re.exec(c.code)?.[1] ?? 0)), 0);
  return `TC_${mod}_${String(max + 1).padStart(3, '0')}`;
}

/** Test-case CSV columns, in the order QA reviews and test-management imports use. */
export const CSV_HEADER = 'Code,Title,Module,Module name,Submodule,Role,Platform,Phase,Release,SOW Reference,Requirement Classification,Type,Priority,Preconditions,Test Data,Steps,Expected,Status,Actual,Bug ID,Comments';

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export function registerQaRoutes(app: FastifyInstance, ctx: ServerContext): void {
  const { store } = ctx;

  // ─── Test cases ───────────────────────────────────────────────────────────
  app.get<{ Params: { pid: string } }>('/api/v1/projects/:pid/testcases', (req) => store.testCases.list(req.params.pid));

  /** Batch create (agent `save_test_cases` and manual add). Duplicate codes update in place. */
  app.post<{ Params: { pid: string } }>('/api/v1/projects/:pid/testcases', async (req) => {
    const { cases, sessionId } = parse(z.object({ cases: z.array(TestCaseInput).min(1).max(100), sessionId: z.string().optional() }), req.body);
    const project = await store.getProject(req.params.pid);
    const existing = await store.testCases.list(req.params.pid);
    const out: TestCase[] = [];
    const moduleOf = (c: { module?: string }): string => c.module || project.module || 'GEN';
    // Module names and platforms first, so each case can tell whether its own platform differs from its module's.
    const modules = recordModules(project.modules, cases.filter((c) => c.moduleName || c.platform).map((c) => ({ module: moduleOf(c), moduleName: c.moduleName, platform: c.platform })));
    if (modules) await store.updateProject(req.params.pid, { modules });
    const moduleSet = modules ?? project.modules;
    for (const { moduleName: _n, platform, ...raw } of cases) {
      const c = dropEmpty(raw);
      const module = moduleOf(c);
      const own = moduleSet?.[module]?.platform ?? (project.platform === 'web' ? 'web' : undefined);
      // A case keeps a platform only when it runs somewhere else than its module (a global or cross-surface case).
      const casePlatformField = platform && platform !== own ? { platform } : {};
      const dup = c.code ? existing.find((e) => e.code === c.code) : undefined;
      if (dup) {
        out.push(await store.testCases.update(req.params.pid, dup.id, (cur) => {
          const { platform: _old, ...base } = cur;
          const next: TestCase = { ...base, ...(platform ? casePlatformField : cur.platform ? { platform: cur.platform } : {}), ...c, code: cur.code, module };
          // New steps or expectations: the earlier pass/fail was for the old case, so it has to be run again.
          if (!c.status && invalidatesResult(cur, next)) return { ...next, status: 'pending', actual: c.actual };
          return { ...next, status: c.status ?? cur.status };
        }));
        continue;
      }
      const ts = now();
      const tc: TestCase = { ...c, ...casePlatformField, status: c.status ?? 'pending', id: newId('tc'), projectId: req.params.pid, sessionId, module, code: c.code ?? nextCode(existing, module), createdAt: ts, updatedAt: ts };
      existing.push(tc);
      out.push(await store.testCases.put(tc));
    }
    ctx.bus.publish({ type: 'testcases.changed', timestamp: now(), projectId: req.params.pid });
    return out;
  });

  app.put<{ Params: { pid: string; id: string } }>('/api/v1/projects/:pid/testcases/:id', async (req) => {
    // Here `platform` is the case's own platform; null goes back to the module's. A null requirement clears it.
    const { moduleName: _n, platform, basis, ...patch } = parse(TestCaseInput.partial().extend({
      platform: CASE_PLATFORM.nullable().optional(), basis: z.enum(['sow', 'recommendation', 'clarification']).nullable().optional(),
    }), req.body);
    return store.testCases.update(req.params.pid, req.params.id, (c) => {
      const { platform: curPlatform, basis: curBasis, ...rest } = c;
      const own = platform === undefined ? curPlatform : platform ?? undefined;
      const b = basis === undefined ? curBasis : basis ?? undefined;
      return dropEmpty({ ...rest, ...(own ? { platform: own } : {}), ...(b ? { basis: b } : {}), ...patch, code: c.code });
    });
  });

  /** Name modules and say whether they test the app, the web or both (the App / Web tabs). An empty name or a null platform clears it. */
  app.put<{ Params: { pid: string } }>('/api/v1/projects/:pid/modules', async (req) => {
    const { modules } = parse(ModulesInput, req.body);
    const project = await store.getProject(req.params.pid);
    const next: Record<string, ProjectModule> = { ...(project.modules ?? {}) };
    for (const [code, m] of Object.entries(modules)) {
      const cur = next[code] ?? {};
      const name = m.name === undefined ? cur.name : m.name || undefined;
      const platform = m.platform === undefined ? cur.platform : m.platform ?? undefined;
      if (name || platform) next[code] = { ...(name ? { name } : {}), ...(platform ? { platform } : {}) };
      else delete next[code];
    }
    const saved = await store.updateProject(req.params.pid, { modules: next });
    ctx.bus.publish({ type: 'testcases.changed', timestamp: now(), projectId: req.params.pid });
    return saved;
  });

  /** Update by code (agent `update_test_case`). */
  app.patch<{ Params: { pid: string; code: string } }>('/api/v1/projects/:pid/testcases/by-code/:code', async (req) => {
    const { sessionId, ...patch } = parse(z.object({
      status: z.enum(['draft', 'pending', 'passed', 'failed', 'blocked']).optional(),
      actual: z.string().max(LIMITS.longText).optional(),
      /** The agent session recording it: a regression pass keeps its own copy of the result. */
      sessionId: z.string().max(80).optional(),
    }), req.body);
    const tc = (await store.testCases.list(req.params.pid)).find((c) => c.code === req.params.code);
    if (!tc) throw new HttpError(404, `test case ${req.params.code} not found`);
    const status = patch.status === 'failed' && isEnvironmentError(patch.actual) ? 'blocked' : patch.status;
    const updated = await store.testCases.update(req.params.pid, tc.id, (c) => ({ ...c, ...patch, ...(status ? { status } : {}) }));
    if (status === 'passed' || status === 'failed' || status === 'blocked') {
      await recordCaseResult(ctx, req.params.pid, sessionId, { code: tc.code, status, ...(patch.actual ? { actual: patch.actual } : {}), source: 'agent' });
    }
    ctx.bus.publish({ type: 'testcases.changed', timestamp: now(), projectId: req.params.pid });
    return updated;
  });

  app.delete<{ Params: { pid: string; id: string } }>('/api/v1/projects/:pid/testcases/:id', async (req) => {
    await store.testCases.remove(req.params.pid, req.params.id);
    return { deleted: true };
  });

  app.get<{ Params: { pid: string } }>('/api/v1/projects/:pid/testcases.csv', async (req, reply) => {
    const [rows, project, bugs] = await Promise.all([store.testCases.list(req.params.pid), store.getProject(req.params.pid), store.bugs.list(req.params.pid)]);
    const platforms = modulePlatforms(project, rows);
    // Bug ID: the tracker key once filed (Jira/ClickUp), else MobPilot's id.
    const bugIds = new Map<string, string[]>();
    for (const b of bugs) if (b.testCaseCode) bugIds.set(b.testCaseCode, [...(bugIds.get(b.testCaseCode) ?? []), b.external?.id ?? b.id]);
    // Quote every cell, and stop spreadsheet apps from running a cell as a formula: test-case text
    // often contains text copied from the app under test, so a leading = + - @ (or tab/CR) becomes
    // plain text with an apostrophe in front.
    const q = (raw: string): string => {
      const s = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
      return `"${s.replace(/"/g, '""')}"`;
    };
    const csv = [CSV_HEADER,
      ...rows.sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })).map((c) => [
        c.code, c.title, c.module, project.modules?.[c.module]?.name ?? '', c.submodule ?? '', c.role ?? '', CASE_PLATFORM_LABEL[casePlatform(c, platforms)],
        c.phase ?? '', c.release ?? '', c.sowRef ?? '', c.basis ? CASE_BASIS_LABEL[c.basis] : '', c.type, c.priority, c.preconditions, c.testData ?? '',
        c.steps.map((s, i) => `${i + 1}. ${s}`).join('\n'), c.expected, c.status, c.actual ?? '', (bugIds.get(c.code) ?? []).join(', '), c.notes ?? '',
      ].map(q).join(','))].join('\n');
    return reply.type('text/csv').header('content-disposition', 'attachment; filename="test-cases.csv"').send(csv);
  });

  // ─── Bugs ─────────────────────────────────────────────────────────────────
  app.get<{ Params: { pid: string } }>('/api/v1/projects/:pid/bugs', (req) => store.bugs.list(req.params.pid));

  app.post<{ Params: { pid: string } }>('/api/v1/projects/:pid/bugs', async (req) => {
    const b = parse(BugInput.extend({ sessionId: z.string().optional(), deviceId: z.string().optional(), source: z.enum(['agent', 'user']).default('user') }), req.body);
    // Agent-reported "bugs" that are really tooling/setup failures are refused:
    // they belong in the conversation with the user, not in the bug tracker.
    if (b.source === 'agent' && isEnvironmentError(`${b.title}\n${b.actual}`)) {
      throw new HttpError(422, ENV_BUG_REJECTION);
    }
    const { source: _s, ...fields } = b;
    return createBug(ctx, req.params.pid, fields);
  });

  app.put<{ Params: { pid: string; id: string } }>('/api/v1/projects/:pid/bugs/:id', async (req) => {
    const patch = parse(BugInput.partial(), req.body);
    const before = await store.bugs.get(req.params.pid, req.params.id);
    const saved = await store.bugs.update(req.params.pid, req.params.id, (c) => ({ ...c, ...patch }));
    if (saved.status !== before.status) {
      ctx.bus.publish({ type: 'bug.updated', timestamp: now(), projectId: saved.projectId, bugId: saved.id, title: saved.title, status: saved.status });
    }
    return saved;
  });

  app.delete<{ Params: { pid: string; id: string } }>('/api/v1/projects/:pid/bugs/:id', async (req) => {
    await store.bugs.remove(req.params.pid, req.params.id);
    return { deleted: true };
  });

  app.post<{ Params: { pid: string; id: string } }>('/api/v1/projects/:pid/bugs/:id/file', async (req) => {
    const { system } = parse(z.object({ system: z.enum(['clickup', 'jira']) }), req.body);
    const bug = await store.bugs.get(req.params.pid, req.params.id);
    const settings = await ctx.settings.get();
    const attachments = [];
    for (const id of bug.attachments) {
      const a = await store.artifacts.find(req.params.pid, id);
      if (a) attachments.push({ path: store.artifactPath(a), mime: a.mime });
    }
    let filed;
    if (system === 'clickup') {
      const token = await ctx.settings.secret('clickupToken');
      if (!token || !settings.clickup?.listId) throw new HttpError(400, 'Configure ClickUp in Settings → Integrations first.');
      filed = await fileClickUpTask({ token, listId: settings.clickup.listId }, bug, attachments, ctx.safeFetch);
    } else {
      const token = await ctx.settings.secret('jiraToken');
      if (!token || !settings.jira?.baseUrl) throw new HttpError(400, 'Configure Jira in Settings → Integrations first.');
      filed = await fileJiraIssue({ ...settings.jira, token }, bug, attachments, ctx.safeFetch);
    }
    const saved = await store.bugs.update(req.params.pid, bug.id, (c) => ({ ...c, status: 'filed', external: { system, ...filed } }));
    ctx.bus.publish({ type: 'bug.updated', timestamp: now(), projectId: saved.projectId, bugId: saved.id, title: saved.title, status: saved.status });
    return saved;
  });

  // ─── Scripts ──────────────────────────────────────────────────────────────
  app.get<{ Params: { pid: string } }>('/api/v1/projects/:pid/scripts', (req) => store.scripts.list(req.params.pid));
  app.get<{ Params: { pid: string; id: string } }>('/api/v1/projects/:pid/scripts/:id', (req) => store.scripts.get(req.params.pid, req.params.id));

  app.post<{ Params: { pid: string } }>('/api/v1/projects/:pid/scripts', async (req) => {
    const s = parse(ScriptInput, req.body);
    if (!(s.entry in s.files)) throw new HttpError(400, `entry "${s.entry}" must be one of the files`);
    const project = await store.getProject(req.params.pid);
    const allowed = project.platform === 'web' ? ['playwright'] : hasCompanionWeb(project) ? ['appium-wdio', 'playwright'] : ['appium-wdio'];
    if (!allowed.includes(s.framework)) throw new HttpError(400, `This project uses the ${allowed.join(' or ')} framework — add a web/admin panel URL to the project to write Playwright scripts`);
    const script = await store.saveScript({ ...s, projectId: req.params.pid });
    ctx.bus.publish({ type: 'script.saved', timestamp: now(), projectId: script.projectId, scriptId: script.id, version: script.version });
    return script;
  });

  app.delete<{ Params: { pid: string; id: string } }>('/api/v1/projects/:pid/scripts/:id', async (req) => {
    await store.scripts.remove(req.params.pid, req.params.id);
    return { deleted: true };
  });

  app.post<{ Params: { pid: string; id: string } }>('/api/v1/projects/:pid/scripts/:id/run', async (req) => {
    const { deviceId, wait, sessionId } = parse(z.object({ deviceId: z.string().optional(), wait: z.boolean().optional(), sessionId: z.string().max(80).optional() }), req.body);
    const run = await ctx.runs.start(req.params.pid, req.params.id, { deviceId, sessionId });
    return wait ? ctx.runs.wait(req.params.pid, run.id) : run;
  });

  app.post<{ Params: { pid: string; id: string } }>('/api/v1/projects/:pid/scripts/:id/export', async (req) => {
    const dir = ctx.checkHostPath(parse(z.object({ dir: z.string().min(1) }), req.body).dir, 'export-dir');
    const project = await store.getProject(req.params.pid);
    const s = await store.scripts.get(req.params.pid, req.params.id);
    const all = await store.scripts.list(req.params.pid);
    // Export every script of the same framework so the project is complete.
    const files: Record<string, string> = {};
    for (const x of all.filter((x) => x.framework === s.framework).reverse()) Object.assign(files, x.files);
    const written = s.framework === 'appium-wdio'
      ? await exportAppiumProject(dir, { name: project.name, files, target: { appPackage: project.appPackage, appActivity: project.appActivity, iosBundleId: project.iosBundleId } })
      : await exportPlaywrightProject(dir, project.name, files, project.startUrl);
    return { dir, files: written };
  });

  // ─── Runs ─────────────────────────────────────────────────────────────────
  app.get<{ Params: { pid: string } }>('/api/v1/projects/:pid/runs', (req) => store.runs.list(req.params.pid));
  app.get<{ Params: { pid: string; id: string } }>('/api/v1/projects/:pid/runs/:id', (req) => store.runs.get(req.params.pid, req.params.id));

  app.post<{ Params: { pid: string; id: string } }>('/api/v1/projects/:pid/runs/:id/cancel', async (req) => ({ cancelled: ctx.runs.cancel(req.params.id) }));

  app.delete<{ Params: { pid: string; id: string } }>('/api/v1/projects/:pid/runs/:id', async (req) => {
    await store.runs.remove(req.params.pid, req.params.id);
    return { deleted: true };
  });

  /** Live output of a running run; ends with a `done` frame. */
  app.get<{ Params: { pid: string; id: string } }>('/api/v1/projects/:pid/runs/:id/stream', async (req, reply) => {
    const run = await store.runs.get(req.params.pid, req.params.id);
    reply.hijack();
    const ac = new AbortController();
    reply.raw.on('close', () => ac.abort());
    async function* gen(): AsyncGenerator<unknown> {
      if (run.status !== 'running') { yield { kind: 'done', run }; return; }
      for await (const ev of ctx.runs.hub.iterate(run.id, ac.signal)) {
        yield ev;
        if (ev.kind === 'done') return;
      }
    }
    void sendSse(reply, gen());
  });

  /** Self-contained HTML report (screenshots inlined) for sharing. */
  app.get<{ Params: { pid: string; id: string } }>('/api/v1/projects/:pid/runs/:id/report', async (req, reply) => {
    const run: Run = await store.runs.get(req.params.pid, req.params.id);
    const project = await store.getProject(req.params.pid);
    const img = async (artifactId?: string): Promise<string> => {
      if (!artifactId) return '';
      const a = await store.artifacts.find(req.params.pid, artifactId);
      if (!a || a.kind !== 'screenshot') return '';
      return `<img src="data:${a.mime};base64,${(await readFile(store.artifactPath(a))).toString('base64')}">`;
    };
    const rows = [];
    for (const t of run.tests) {
      rows.push(`<tr class="${t.status}"><td><span class="pill ${t.status}">${t.status}</span></td><td>${esc(t.title)}${t.error ? `<pre>${esc(t.error)}</pre>` : ''}</td><td>${(t.durationMs / 1000).toFixed(1)} s</td><td>${await img(t.screenshot)}</td></tr>`);
    }
    const passed = run.tests.filter((t) => t.status === 'passed').length;
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(project.name)} — ${esc(run.scriptName)}</title>
<style>body{font:14px/1.5 system-ui,sans-serif;margin:32px;color:#111}h1{margin:0 0 4px}small{color:#666}
table{border-collapse:collapse;width:100%;margin-top:24px}td{border-top:1px solid #eee;padding:10px;vertical-align:top}
pre{white-space:pre-wrap;background:#fff4f4;color:#a00;padding:8px;border-radius:6px;font-size:12px}
img{max-width:220px;border:1px solid #ddd;border-radius:8px}.pill{padding:2px 8px;border-radius:99px;font-size:12px;font-weight:600}
.pill.passed{background:#dcfce7;color:#166534}.pill.failed{background:#fee2e2;color:#991b1b}.pill.skipped{background:#eee;color:#555}
.sum{display:flex;gap:24px;margin-top:16px}.sum b{font-size:22px;display:block}</style></head><body>
<h1>${esc(run.scriptName)} <small>v${run.scriptVersion}</small></h1>
<small>${esc(project.name)} · ${run.framework === 'appium-wdio' ? `Android ${esc(run.deviceId ?? '')}` : esc(project.startUrl ?? '')} · ${esc(run.startedAt)}</small>
<div class="sum"><div><b>${run.status.toUpperCase()}</b>status</div><div><b>${passed}/${run.tests.length}</b>passed</div><div><b>${((run.durationMs ?? 0) / 1000).toFixed(1)} s</b>duration</div>${run.flaky ? '<div><b>⚠</b>flaky</div>' : ''}</div>
${run.error ? `<pre>${esc(run.error)}</pre>` : ''}
<table>${rows.join('')}</table><p><small>Generated by MobPilot</small></p></body></html>`;
    return reply.type('text/html').header('content-disposition', `inline; filename="report-${run.id}.html"`).send(html);
  });

  // ─── Artifacts ────────────────────────────────────────────────────────────
  app.get<{ Params: { pid: string } }>('/api/v1/projects/:pid/artifacts', (req) => store.artifacts.list(req.params.pid));

  app.get<{ Params: { pid: string; id: string } }>('/api/v1/projects/:pid/artifacts/:id/file', async (req, reply) => {
    const a = await store.artifacts.get(req.params.pid, req.params.id);
    return reply.type(a.mime).header('cache-control', 'private, max-age=31536000, immutable').send(createReadStream(store.artifactPath(a)));
  });

  /**
   * Agent tool `view_screenshot`: an image artifact as base64 (the agent cannot read the evidence
   * folder itself). Images only, and only of this project.
   */
  app.get<{ Params: { pid: string; id: string } }>('/api/v1/projects/:pid/artifacts/:id/image', async (req) => {
    const a = await store.artifacts.get(req.params.pid, req.params.id);
    if (!/^image\/(png|jpeg|webp)$/.test(a.mime)) throw new HttpError(400, `${a.id} is a ${a.kind} (${a.mime}), not a screenshot`);
    const data = await readFile(store.artifactPath(a));
    if (data.length > 8 * 1024 * 1024) throw new HttpError(413, `${a.id} is too large to show (${Math.round(data.length / 1048576)} MB)`);
    return { id: a.id, kind: a.kind, label: a.label, mime: a.mime, createdAt: a.createdAt, base64: data.toString('base64') };
  });

  /** Absolute path of an artifact (renderer uses it for "show in folder" / trace viewer). */
  app.get<{ Params: { pid: string; id: string } }>('/api/v1/projects/:pid/artifacts/:id/path', async (req) => {
    const a = await store.artifacts.get(req.params.pid, req.params.id);
    return { path: store.artifactPath(a) };
  });
}
