import type { FastifyInstance } from 'fastify';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { BLOCKED_REASONS, BUG_CATEGORIES, CASE_BASIS_LABEL, CASE_PLATFORM_LABEL, LIMITS, bugCaseCodes, casePlatform, hasCompanionWeb, isEnvironmentError, modulePlatforms, resolveWebTab, type BlockedReason, type BugCategory, type ProjectModule, type Run } from '@mobpilot/shared';
import { exportAppiumProject } from '@mobpilot/appium-runner';
import { exportPlaywrightProject } from '@mobpilot/web-runner';
import { fileClickUpTask, fileJiraIssue } from '@mobpilot/integrations';
import { newId, now } from '@mobpilot/store';
import { ENV_BUG_REJECTION, createBug } from '../services/bugs';
import { mergeBugs, splitBug } from '../services/common-bugs';
import { blockedNotice } from '../services/blocked';
import { TestCaseInput, dropEmpty, saveCases } from '../services/testcases';
import { recordCaseResult } from '../services/passes';
import type { ServerContext } from '../context';
import { sendSse } from '../sse';
import { HttpError, parse } from '../util';

const PRIORITY = z.enum(['Critical', 'High', 'Medium', 'Low']);
const CASE_PLATFORM = z.enum(['app', 'web', 'both']);
const BLOCKED = z.enum(BLOCKED_REASONS as [BlockedReason, ...BlockedReason[]]);
const BLOCKED_WITHOUT_REASON = 'Say why it is blocked with blockedReason: "bug" (a reported bug stands in the way), "sign-in", "data", "environment" (device, browser, server, a 429), "not-in-build" or "question" (waiting for an answer). '
  + 'If you did not try it, leave it pending. If the app itself stopped you, it is failed, with a bug.';

// Same codes test cases use (up to 60 characters). Starting with a letter or digit keeps keys like __proto__ out.
const MODULE_CODE = z.string().regex(/^[A-Za-z0-9][\w .&-]{0,59}$/, 'a module code such as WFAUTH');
export const ModulesInput = z.object({
  modules: z.record(MODULE_CODE, z.object({
    name: z.string().trim().max(80).optional(),
    platform: z.enum(['app', 'web', 'both']).nullable().optional(),
    portal: z.string().trim().max(80).nullable().optional(),
  })).refine((m) => Object.keys(m).length <= 300, 'at most 300 modules'),
});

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
    return saveCases(ctx, req.params.pid, cases, sessionId);
  });

  app.put<{ Params: { pid: string; id: string } }>('/api/v1/projects/:pid/testcases/:id', async (req) => {
    // Here `platform` is the case's own platform; null goes back to the module's. A null requirement clears it.
    const { moduleName: _n, platform, basis, blockedReason, ...patch } = parse(TestCaseInput.partial().extend({
      platform: CASE_PLATFORM.nullable().optional(), basis: z.enum(['sow', 'recommendation', 'clarification']).nullable().optional(),
      blockedReason: BLOCKED.nullable().optional(),
    }), req.body);
    return store.testCases.update(req.params.pid, req.params.id, (c) => {
      const { platform: curPlatform, basis: curBasis, blockedReason: curReason, ...rest } = c;
      const reason = blockedReason === undefined ? curReason : blockedReason ?? undefined;
      const own = platform === undefined ? curPlatform : platform ?? undefined;
      const b = basis === undefined ? curBasis : basis ?? undefined;
      return dropEmpty({
        ...rest, ...(own ? { platform: own } : {}), ...(b ? { basis: b } : {}), ...(reason && (patch.status ?? c.status) === 'blocked' ? { blockedReason: reason } : {}),
        ...patch, code: c.code,
      });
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
      const portal = m.portal === undefined ? cur.portal : m.portal ? resolveWebTab(project, m.portal)?.key : undefined;
      if (name || platform || portal) next[code] = { ...(name ? { name } : {}), ...(platform ? { platform } : {}), ...(portal ? { portal } : {}) };
      else delete next[code];
    }
    const saved = await store.updateProject(req.params.pid, { modules: next });
    ctx.bus.publish({ type: 'testcases.changed', timestamp: now(), projectId: req.params.pid });
    return saved;
  });

  /** Update by code (agent `update_test_case`). */
  app.patch<{ Params: { pid: string; code: string } }>('/api/v1/projects/:pid/testcases/by-code/:code', async (req) => {
    const { sessionId, blockedReason, ...patch } = parse(z.object({
      status: z.enum(['draft', 'pending', 'passed', 'failed', 'blocked']).optional(),
      actual: z.string().max(LIMITS.longText).optional(),
      /** Why it is blocked: the agent always says. */
      blockedReason: BLOCKED.optional(),
      /** The agent session recording it: a regression pass keeps its own copy of the result. */
      sessionId: z.string().max(80).optional(),
    }), req.body);
    const tc = (await store.testCases.list(req.params.pid)).find((c) => c.code === req.params.code);
    if (!tc) throw new HttpError(404, `test case ${req.params.code} not found`);
    // What the agent calls a failure is sometimes its own setup: that says nothing about the app.
    const setup = patch.status === 'failed' && isEnvironmentError(patch.actual);
    const status = setup ? 'blocked' : patch.status;
    const reason: BlockedReason | undefined = status !== 'blocked' ? undefined : setup ? 'environment' : blockedReason;
    if (status === 'blocked' && sessionId && !reason) throw new HttpError(422, BLOCKED_WITHOUT_REASON);
    const updated = await store.testCases.update(req.params.pid, tc.id, ({ blockedReason: was, ...c }) => {
      const why = status ? reason : was;
      return { ...c, ...patch, ...(status ? { status } : {}), ...(why ? { blockedReason: why } : {}) };
    });
    if (status === 'passed' || status === 'failed' || status === 'blocked') {
      await recordCaseResult(ctx, req.params.pid, sessionId, { code: tc.code, status, ...(reason ? { blockedReason: reason } : {}), ...(patch.actual ? { actual: patch.actual } : {}), source: 'agent' });
    }
    ctx.bus.publish({ type: 'testcases.changed', timestamp: now(), projectId: req.params.pid });
    const notice = blockedNotice(sessionId, { code: tc.code, status, reason }, setup);
    return { ...updated, ...(notice ? { notice } : {}) };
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
    for (const b of bugs) for (const code of bugCaseCodes(b)) bugIds.set(code, [...(bugIds.get(code) ?? []), b.external?.id ?? b.id]);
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

  /** Merges bugs that are one problem into one common bug, with each of them as a place of it. */
  app.post<{ Params: { pid: string } }>('/api/v1/projects/:pid/bugs/merge', async (req) => {
    const b = parse(z.object({ bugIds: z.array(z.string().max(80)).min(2).max(100), title: z.string().trim().min(1).max(LIMITS.title).optional() }), req.body);
    return mergeBugs(ctx, req.params.pid, b.bugIds, { title: b.title });
  });

  /** Undoes a merge: every place but the first (or just the one given) is a bug of its own again. */
  app.post<{ Params: { pid: string; id: string } }>('/api/v1/projects/:pid/bugs/:id/split', async (req) => {
    const { placeId } = parse(z.object({ placeId: z.string().max(80).optional() }), req.body ?? {});
    return splitBug(ctx, req.params.pid, req.params.id, placeId);
  });

  app.post<{ Params: { pid: string; id: string } }>('/api/v1/projects/:pid/bugs/:id/file', async (req) => {
    const { system } = parse(z.object({ system: z.enum(['clickup', 'jira']) }), req.body);
    const [bug, project] = await Promise.all([store.bugs.get(req.params.pid, req.params.id), store.getProject(req.params.pid)]);
    const settings = await ctx.settings.get();
    const attachments = [];
    // A common bug: its own evidence, then the first picture of every other place.
    const evidence = [...bug.attachments, ...(bug.places ?? []).slice(1).map((x) => x.attachments[0])].filter((x): x is string => !!x);
    for (const id of [...new Set(evidence)].slice(0, 40)) {
      const a = await store.artifacts.find(req.params.pid, id);
      if (a) attachments.push({ path: store.artifactPath(a), mime: a.mime });
    }
    let filed;
    if (system === 'clickup') {
      const token = await ctx.settings.secret('clickupToken');
      if (!token || !settings.clickup?.listId) throw new HttpError(400, 'Configure ClickUp in Settings → Integrations first.');
      filed = await fileClickUpTask({ token, listId: settings.clickup.listId }, bug, attachments, ctx.safeFetch, project);
    } else {
      const token = await ctx.settings.secret('jiraToken');
      if (!token || !settings.jira?.baseUrl) throw new HttpError(400, 'Configure Jira in Settings → Integrations first.');
      filed = await fileJiraIssue({ ...settings.jira, token }, bug, attachments, ctx.safeFetch, project);
    }
    const saved = await store.bugs.update(req.params.pid, bug.id, (c) => ({ ...c, status: 'filed', external: { system, ...filed, ...(bug.places?.length ? { places: bug.places.length } : {}) } }));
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
