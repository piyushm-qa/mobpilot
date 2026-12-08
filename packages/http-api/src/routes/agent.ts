import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { auditBrief } from '@mobpilot/build-audit';
import { NotFoundError } from '@mobpilot/store';
import { z } from 'zod';
import { BUG_ACTIONS, BUG_CATEGORIES, LIMITS, appIdFor, bugSurface, canTestOnWeb, testCaseCoverage, type AgentQuestion, type BugCategory, type StoredEvent } from '@mobpilot/shared';
import type { ServerContext } from '../context';
import { answerText } from '../services/questions';
import { agentViewPaths, syncAgentView } from '../services/agent-view';
import { Highlight, prepareBugDraft, resolveBugReview } from '../services/bugs';
import { assertNoWorkingPass } from '../services/passes';
import { devicePlatformOf } from '../services/agents';
import { sendSse } from '../sse';
import { HttpError, parse } from '../util';

/** Content types for the screenshot extensions the store writes. */
const IMAGE_TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };

export function registerAgentRoutes(app: FastifyInstance, ctx: ServerContext): void {
  const { store, agents } = ctx;

  app.get<{ Params: { pid: string } }>('/api/v1/projects/:pid/sessions', async (req) => {
    const list = await store.sessions.list(req.params.pid);
    return list.map((s) => ({ ...s, live: agents.isLive(s.id) }));
  });

  app.post<{ Params: { pid: string } }>('/api/v1/projects/:pid/sessions', async (req) => {
    const b = parse(z.object({
      // 'regenerate' starts from the Test cases page (POST …/testcases/regenerate), which keeps a copy first.
      mode: z.enum(['kickoff', 'explore', 'generate', 'heal', 'chat', 'security']),
      goal: z.string().max(LIMITS.sessionGoal).default(''),
      deviceId: z.string().optional(),
      title: z.string().max(120).optional(),
      scriptId: z.string().optional(),
      runId: z.string().optional(),
      /** 'web': test an Android project's web URLs only, without a device. */
      target: z.enum(['app', 'web']).optional(),
    }), req.body);
    const { target, ...rest } = b;
    // A bug retest or regression pass drives the device and the browser: a second agent would fight it.
    await assertNoWorkingPass(ctx, req.params.pid);
    if (target === 'web') {
      const project = await store.getProject(req.params.pid);
      if (project.platform === 'android' && !canTestOnWeb(project)) {
        throw new HttpError(400, 'Add a web URL to the project first (Projects → Edit project → Web URLs)');
      }
      // Web only: no device for this session.
      return agents.start({ projectId: req.params.pid, ...rest, deviceId: undefined, target: project.platform === 'android' ? 'web' : undefined });
    }
    return agents.start({ projectId: req.params.pid, ...rest });
  });

  app.get<{ Params: { pid: string; sid: string } }>('/api/v1/projects/:pid/sessions/:sid', async (req) => {
    const session = await store.sessions.get(req.params.pid, req.params.sid);
    return {
      session: { ...session, live: agents.isLive(session.id) },
      events: await store.readEvents(req.params.pid, req.params.sid),
      pending: agents.questions.pendingFor(session.id),
    };
  });

  /**
   * A screenshot from one of the session's tool results. The log keeps only its file name, so a long
   * session stays small enough to open. The name is checked against the pattern the store writes.
   */
  app.get<{ Params: { pid: string; sid: string; name: string } }>('/api/v1/projects/:pid/sessions/:sid/images/:name', async (req, reply) => {
    const path = store.sessionImagePath(req.params.pid, req.params.sid, req.params.name);
    await store.sessions.get(req.params.pid, req.params.sid);
    let data: Buffer;
    try {
      data = await readFile(path);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw new NotFoundError(`screenshot ${req.params.name}`);
      throw e;
    }
    return reply.headers({
      'content-type': IMAGE_TYPES[extname(path)] ?? 'application/octet-stream',
      'x-content-type-options': 'nosniff',
      'content-security-policy': 'sandbox; default-src \'none\'',
      'cache-control': 'private, max-age=31536000, immutable',
    }).send(data);
  });

  /** A session's open questions only, without its event log: polled by pages that show "waiting for your answer". */
  app.get<{ Params: { pid: string; sid: string } }>('/api/v1/projects/:pid/sessions/:sid/questions', async (req) => {
    const session = await store.sessions.get(req.params.pid, req.params.sid);
    return agents.questions.pendingFor(session.id);
  });

  /** Replays events after `since` then streams live ones (text deltas included). */
  app.get<{ Params: { pid: string; sid: string }; Querystring: { since?: string } }>(
    '/api/v1/projects/:pid/sessions/:sid/stream',
    async (req, reply) => {
      await store.sessions.get(req.params.pid, req.params.sid);
      const since = Number(req.query.since ?? -1);
      reply.hijack();
      const ac = new AbortController();
      reply.raw.on('close', () => ac.abort());
      const keepAlive = setInterval(() => { if (!reply.raw.writableEnded) reply.raw.write(': ping\n\n'); }, 20_000);
      async function* gen(): AsyncGenerator<StoredEvent> {
        // Subscribe before replaying so nothing slips between the two.
        const live = ctx.agents.hub.iterate(req.params.sid, ac.signal);
        const first = live.next();
        let maxSeq = since;
        for (const e of await store.readEvents(req.params.pid, req.params.sid)) {
          if (e.seq > since) { maxSeq = Math.max(maxSeq, e.seq); yield e; }
        }
        let next = first;
        while (!ac.signal.aborted) {
          const r = await next;
          if (r.done) return;
          if (r.value.kind === 'text_delta' || r.value.seq > maxSeq) yield r.value;
          next = live.next();
        }
      }
      try { await sendSse(reply, gen()); } finally { clearInterval(keepAlive); }
    },
  );

  app.post<{ Params: { pid: string; sid: string } }>('/api/v1/projects/:pid/sessions/:sid/messages', async (req) => {
    const { text } = parse(z.object({ text: z.string().trim().min(1).max(LIMITS.message) }), req.body);
    // Writing test cases from the documents does not touch the screen, so it may go on beside a pass.
    if ((await store.sessions.get(req.params.pid, req.params.sid)).mode !== 'testcases') await assertNoWorkingPass(ctx, req.params.pid, req.params.sid);
    await agents.reply(req.params.pid, req.params.sid, text);
    return { delivered: true };
  });

  app.post<{ Params: { pid: string; sid: string } }>('/api/v1/projects/:pid/sessions/:sid/stop', async (req) => {
    await agents.stop(req.params.pid, req.params.sid);
    return { stopped: true };
  });

  app.put<{ Params: { pid: string; sid: string } }>('/api/v1/projects/:pid/sessions/:sid', async (req) => {
    const { title } = parse(z.object({ title: z.string().trim().min(1).max(120) }), req.body);
    return store.sessions.update(req.params.pid, req.params.sid, (s) => ({ ...s, title }));
  });

  app.delete<{ Params: { pid: string; sid: string } }>('/api/v1/projects/:pid/sessions/:sid', async (req) => {
    await agents.delete(req.params.pid, req.params.sid);
    return { deleted: true };
  });

  app.post<{ Params: { qid: string } }>('/api/v1/questions/:qid/answer', async (req) => {
    const a = parse(z.object({
      selected: z.array(z.string().max(500)).max(20).default([]),
      text: z.string().max(LIMITS.message).optional(),
      approved: z.boolean().optional(),
    }), req.body);
    const q = agents.questions.get(req.params.qid);
    if (q?.kind === 'bug' && !q.answer) return answerBug(q, a.selected[0] ?? BUG_ACTIONS.save, a);
    return agents.questions.answer(req.params.qid, a);
  });

  /** Applies a decision on an agent-reported bug (from the user, or automatically when bugs auto-save). */
  async function answerBug(q: AgentQuestion, choice: string, a: { text?: string; approved?: boolean } = {}) {
    const projectId = agents.projectOf(q.sessionId);
    const bugId = projectId ? await resolveBugReview(ctx, projectId, q, choice, a.text) : undefined;
    const answered = agents.questions.answer(q.id, { ...a, selected: [choice], ...(bugId ? { bugId } : {}) });
    // "Save & stop": give the agent a moment to wrap up, then end the session.
    if (choice === BUG_ACTIONS.stop && projectId) setTimeout(() => { void agents.stop(projectId, q.sessionId).catch(() => undefined); }, 15_000);
    return answered;
  }

  // ─── MCP-facing endpoints (called by the mobpilot MCP server) ─────────────

  /** Everything the agent needs to orient itself in one call. */
  app.get<{ Querystring: { projectId?: string; sessionId?: string; deviceId?: string } }>('/api/v1/mcp/context', async (req) => {
    const pid = req.query.projectId;
    if (!pid) throw new HttpError(400, 'projectId required');
    const [project, docs, cases, scripts, runs, bugs, audits] = await Promise.all([
      store.getProject(pid), store.docs.list(pid), store.testCases.list(pid), store.scripts.list(pid), store.runs.list(pid), store.bugs.list(pid), store.audits.list(pid),
    ]);
    await syncAgentView(store, pid); // documents uploaded mid-session become readable too
    const devices = project.platform === 'android' ? await ctx.engine.listDevices().catch(() => []) : [];
    const selected = req.query.deviceId;
    const platform = selected ? devices.find((d) => d.id === selected)?.platform ?? devicePlatformOf(selected) : undefined;
    // The audit of the build for this device's platform: an Android audit says nothing about the iOS build.
    const audit = platform ? audits.find((a) => (a.platform ?? 'android') === platform) : audits[0];
    return {
      project,
      selectedDevice: selected ?? null,
      // Which app is under test follows the device: the Android package on Android, the bundle ID on an iPhone.
      ...(platform ? { selectedDevicePlatform: platform, appUnderTest: appIdFor(project, platform) ?? `not set — ask me for the ${platform === 'ios' ? 'iOS bundle ID' : 'Android package'}` } : {}),
      devices,
      documents: docs.map((d) => ({ name: d.name, kind: d.kind, ...agentViewPaths(store, d), sizeKb: Math.round(d.size / 1024) })),
      // Count per module and type, so thin areas (e.g. no Security or Boundary cases in PAYMENT) are visible.
      testCaseCoverage: testCaseCoverage(cases),
      testCases: cases.length <= 200
        ? cases.map((c) => ({ code: c.code, module: c.module, type: c.type, title: c.title, priority: c.priority, status: c.status }))
        : `${cases.length} cases: read them with get_test_cases (by module or codes); counts are in testCaseCoverage.`,
      scripts: scripts.map((s) => ({ scriptId: s.id, name: s.name, version: s.version, entry: s.entry, files: Object.keys(s.files), covers: s.covers })),
      recentRuns: runs.slice(0, 5).map((r) => ({ runId: r.id, script: r.scriptName, status: r.status, passed: r.tests.filter((t) => t.status === 'passed').length, total: r.tests.length })),
      openBugs: bugs.filter((b) => b.status !== 'closed').map((b) => ({
        bugId: b.id, title: b.title, severity: b.severity, status: b.status, surface: bugSurface(b, project),
        ...(b.testCaseCode ? { testCaseCode: b.testCaseCode } : {}), ...(b.reproducibility ? { reproducibility: b.reproducibility } : {}),
      })),
      buildAudit: project.platform === 'web' ? 'not applicable (web project)'
        : audit ? { auditId: audit.id, createdAt: audit.createdAt, platform: audit.platform ?? 'android', app: `${audit.app.packageName} ${audit.app.versionName ?? ''}`, counts: audit.counts, hint: 'Call get_build_audit for the findings.' }
        : 'none yet — call get_build_audit before testing',
    };
  });

  /**
   * Agent-facing build audit for the device's platform: the latest one, or a fresh one (pulls the APK from an
   * Android device). An iPhone can't hand over its app, so there the audit comes from the .ipa the user chose in
   * Build audit. `text` holds build contents (untrusted); `note` is MobPilot's own guidance.
   */
  app.get<{ Querystring: { projectId?: string; deviceId?: string; refresh?: string } }>('/api/v1/mcp/audit', async (req) => {
    const pid = req.query.projectId;
    if (!pid) throw new HttpError(400, 'projectId required');
    const platform = devicePlatformOf(req.query.deviceId);
    const audits = await store.audits.list(pid);
    const latest = platform ? audits.find((a) => (a.platform ?? 'android') === platform) : audits[0];
    if (platform === 'ios') {
      const ask = "Ask the user to choose the build's .ipa file in the Build audit screen (the developer can export it from the same Xcode archive they uploaded to TestFlight), then call get_build_audit again.";
      if (!latest) return { note: `No audit of the iOS build yet. MobPilot can't copy an app off an iPhone, so it can't audit the installed build by itself. ${ask} You can test without it: say in your summary that the build was not audited.` };
      return {
        ...(req.query.refresh === '1' ? { note: `MobPilot can't copy an app off an iPhone, so it can't re-audit the installed build. If a newer build is installed, ${ask[0]!.toLowerCase()}${ask.slice(1)} The latest iOS audit follows.` } : {}),
        text: auditBrief(latest),
      };
    }
    const audit = latest && req.query.refresh !== '1' ? latest : await ctx.audits.runNow(pid, { deviceId: req.query.deviceId });
    return { text: auditBrief(audit) };
  });

  app.post('/api/v1/mcp/ask', async (req) => {
    const b = parse(z.object({
      projectId: z.string(),
      sessionId: z.string(),
      kind: z.enum(['question', 'approval']),
      question: z.string().min(1).max(2000),
      header: z.string().max(40).optional(),
      body: z.string().max(40_000).optional(),
      options: z.array(z.object({ label: z.string().min(1).max(200), description: z.string().max(500).optional() })).max(8).optional(),
      multiSelect: z.boolean().optional(),
      allowFreeText: z.boolean().optional(),
    }), req.body);
    agents.bind(b.sessionId, b.projectId);
    const q = agents.questions.ask(b);
    return { questionId: q.id };
  });

  /**
   * Agent found a bug: capture + highlight it, then save it straight away (default) or
   * pause for the user's review when auto-save is off. Either way the agent polls the
   * result like /mcp/ask, and the chat shows the bug card.
   */
  app.post('/api/v1/mcp/bug', async (req) => {
    const PRI = z.enum(['Critical', 'High', 'Medium', 'Low']);
    const b = parse(z.object({
      projectId: z.string(),
      sessionId: z.string(),
      deviceId: z.string().optional(),
      surface: z.enum(['app', 'web']).optional(),
      title: z.string().trim().min(1).max(LIMITS.title),
      module: z.string().trim().max(120).optional(),
      note: z.string().max(LIMITS.longText).optional(),
      description: z.string().max(LIMITS.longText).default(''),
      category: z.enum(BUG_CATEGORIES as [BugCategory, ...BugCategory[]]).default('Functional'),
      severity: PRI.default('Medium'),
      priority: PRI.optional(),
      reproducibility: z.enum(['Always', 'Intermittent', 'Once']).optional(),
      preconditions: z.string().max(LIMITS.longText).optional(),
      testData: z.string().max(LIMITS.longText).optional(),
      steps: z.array(z.string().max(LIMITS.step)).max(LIMITS.steps).default([]),
      expected: z.string().max(LIMITS.longText).default(''),
      actual: z.string().max(LIMITS.longText).default(''),
      testCaseCode: z.string().max(40).optional(),
      highlight: Highlight.optional(),
      highlights: z.array(Highlight).max(5).optional(),
      screenshot: z.string().optional(),
      video: z.string().optional(),
      attachments: z.array(z.string()).max(20).default([]),
    }), req.body);
    agents.bind(b.sessionId, b.projectId);
    const { sessionId, ...input } = b;
    const draft = await prepareBugDraft(ctx, input);
    const q = agents.questions.ask({ sessionId, kind: 'bug', header: `${draft.category} bug found`, question: draft.title, bug: { ...draft, deviceId: b.surface === 'web' ? undefined : b.deviceId }, allowFreeText: true });
    if ((await ctx.settings.get()).autoSaveBugs) await answerBug(q, BUG_ACTIONS.save);
    return { questionId: q.id };
  });

  /** Long-poll slice: waits ≤ 25 s; `pending: true` means call again. */
  app.get<{ Params: { qid: string } }>('/api/v1/mcp/ask/:qid', async (req) => {
    const q = agents.questions.get(req.params.qid);
    if (!q) throw new HttpError(404, 'unknown question');
    const a = await agents.questions.wait(req.params.qid, 25_000);
    if (a === undefined) return { pending: true };
    return { pending: false, cancelled: a === null, answer: a, text: answerText(q, a) };
  });
}
