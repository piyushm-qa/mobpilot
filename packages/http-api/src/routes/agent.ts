import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { auditBrief } from '@mobpilot/build-audit';
import { NotFoundError } from '@mobpilot/store';
import { z } from 'zod';
import { AGENT_MODEL_PATTERN, BUG_ACTIONS, BUG_CATEGORIES, LIMITS, appIdFor, bugCaseCodes, bugSurface, canTestOnWeb, isCommonBug, placeLabel, testCaseCoverage, type AgentQuestion, type BugCategory, type StoredEvent } from '@mobpilot/shared';
import type { ServerContext } from '../context';
import { answerText } from '../services/questions';
import { agentViewPaths, readableFor, syncAgentView } from '../services/agent-view';
import { readBrief } from '../services/handover';
import { Highlight, prepareBugDraft, refuseEnvironmentBug, resolveBugReview } from '../services/bugs';
import { Depth, applyCleanup, approveCases, casesToWrite } from '../services/testcases';
import { bugLock, knownPlace, likelySame, likelySameText, reopenBug, sameBug } from '../services/common-bugs';
import { resolvePortal } from '../services/web-portals';
import { devicePlatformOf } from '../services/agents';
import { isTeamMode } from '../services/teams';
import { sendSse } from '../sse';
import { HttpError, parse } from '../util';

/** A model for one conversation, and its program when the model alone does not say (its default, ''). */
const ModelChoice = z.object({
  model: z.string().max(100).regex(AGENT_MODEL_PATTERN, 'Enter a model ID like claude-opus-5-5'),
  harness: z.enum(['claude', 'codex']).optional(),
});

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
      /** How many test cases to write. */
      depth: Depth.optional(),
      /** A team run: one agent per surface (portal keys, and "app" for the phone), planned by a lead. */
      team: z.object({ surfaces: z.array(z.string().min(1).max(80)).min(2).max(11) }).optional(),
    }), req.body);
    const { target, team, ...rest } = b;
    if (team) {
      if (!isTeamMode(rest.mode)) throw new HttpError(400, 'Kickoff, explore, security and script runs can split by portal; this mode runs as one agent.');
      const { lead } = await ctx.teams.start(req.params.pid, { mode: rest.mode, goal: rest.goal, surfaces: team.surfaces, ...(rest.deviceId ? { deviceId: rest.deviceId } : {}), ...(rest.title ? { title: rest.title } : {}), ...(rest.depth ? { depth: rest.depth } : {}) });
      return lead;
    }
    // Another agent working on the same phone or portal (a pass, a team member…) makes the orchestrator refuse it (409).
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
    // Carrying on needs the session's phone and portals: while another agent works on them, the orchestrator
    // refuses (409). Writing test cases from documents touches no screen, so it may go on beside a pass.
    await agents.reply(req.params.pid, req.params.sid, text);
    return { delivered: true };
  });

  app.post<{ Params: { pid: string; sid: string } }>('/api/v1/projects/:pid/sessions/:sid/stop', async (req) => {
    // Stopping a team run's lead stops the whole run.
    const s = await store.sessions.get(req.params.pid, req.params.sid);
    if (s.role === 'lead' && s.parentId) { await ctx.teams.stop(req.params.pid, s.parentId); return { stopped: true }; }
    await agents.stop(req.params.pid, req.params.sid);
    return { stopped: true };
  });

  app.put<{ Params: { pid: string; sid: string } }>('/api/v1/projects/:pid/sessions/:sid', async (req) => {
    const { title } = parse(z.object({ title: z.string().trim().min(1).max(120) }), req.body);
    return store.sessions.update(req.params.pid, req.params.sid, (s) => ({ ...s, title }));
  });

  /**
   * This conversation's model, from its next message; the agent's default stays. A model of the other program moves the
   * conversation there with its next message (a hand-over). `harness`: the program, when the model alone does not say.
   */
  app.put<{ Params: { pid: string; sid: string } }>('/api/v1/projects/:pid/sessions/:sid/model', async (req) => {
    const { model, harness } = parse(ModelChoice, req.body);
    return agents.setSessionModel(req.params.pid, req.params.sid, model, harness);
  });

  /** "Carry on with another model": moves the conversation to this model and carries it on (503 with the reason when no account of its program is free). */
  app.post<{ Params: { pid: string; sid: string } }>('/api/v1/projects/:pid/sessions/:sid/carry-on', async (req) => {
    const { model, harness } = parse(ModelChoice, req.body);
    return agents.carryOn(req.params.pid, req.params.sid, model, harness);
  });

  /** What the n-th hand-over of a conversation gave its new agent ("See what it got"). */
  app.get<{ Params: { pid: string; sid: string; n: string } }>('/api/v1/projects/:pid/sessions/:sid/handovers/:n', async (req) => {
    const { n } = parse(z.object({ n: z.coerce.number().int().min(1).max(10_000) }), req.params);
    await store.sessions.get(req.params.pid, req.params.sid);
    return { text: await readBrief(store, req.params.pid, req.params.sid, n) };
  });

  /** Settings → Agent: whether Claude Code and Codex can run agents here, and the models the Codex account can use. */
  app.get<{ Querystring: { fresh?: string } }>('/api/v1/agents/models', async (req) => ctx.harnesses.status(req.query.fresh === '1'));

  app.delete<{ Params: { pid: string; sid: string } }>('/api/v1/projects/:pid/sessions/:sid', async (req) => {
    await agents.delete(req.params.pid, req.params.sid);
    return { deleted: true };
  });

  app.post<{ Params: { qid: string } }>('/api/v1/questions/:qid/answer', async (req) => {
    const a = parse(z.object({
      selected: z.array(z.string().max(500)).max(20).default([]),
      text: z.string().max(LIMITS.message).optional(),
      approved: z.boolean().optional(),
      /** Test-case titles, and clean-ups: the ids the user took off the list. */
      removed: z.array(z.string().max(20)).max(1000).optional(),
    }), req.body);
    const q = agents.questions.get(req.params.qid);
    if (q?.kind === 'bug' && !q.answer) return answerBug(q, a.selected[0] ?? BUG_ACTIONS.save, a);
    if ((q?.kind === 'cases' || q?.kind === 'cleanup') && !q.answer) {
      const projectId = agents.projectOf(q.sessionId);
      const approved = !!projectId && (a.approved ?? a.selected.includes('Approve'));
      if (approved && q.kind === 'cases') {
        const kept = await approveCases(ctx, projectId, q, a.removed ?? []);
        return agents.questions.answer(q.id, { ...a, approved: kept > 0 });
      }
      if (approved) {
        const { removed, stayed } = await applyCleanup(ctx, projectId, q, a.removed ?? []);
        return agents.questions.answer(q.id, { ...a, approved: removed.length > 0, removed: stayed });
      }
      return agents.questions.answer(q.id, { ...a, approved: false });
    }
    return agents.questions.answer(req.params.qid, a);
  });

  /** Applies a decision on an agent-reported bug (from the user, or automatically when bugs auto-save). */
  async function answerBug(q: AgentQuestion, choice: string, a: { text?: string; approved?: boolean } = {}) {
    const projectId = agents.projectOf(q.sessionId);
    const saved = projectId ? await resolveBugReview(ctx, projectId, q, choice, a.text) : undefined;
    const answered = agents.questions.answer(q.id, { ...a, selected: [choice], ...(saved ?? {}) });
    // "Save & stop": give the agent a moment to wrap up, then end the session.
    if (choice === BUG_ACTIONS.stop && projectId) setTimeout(() => { void agents.stop(projectId, q.sessionId).catch(() => undefined); }, 15_000);
    return answered;
  }

  // ─── MCP-facing endpoints (called by the mobpilot MCP server) ─────────────

  /**
   * read_file, for agents on Codex: a MobPilot guide, one of this project's documents, or this session's conversation
   * after a hand-over; nothing else (readableFor).
   */
  app.get<{ Querystring: { projectId?: string; path?: string; sessionId?: string } }>('/api/v1/mcp/read', async (req) => {
    const { projectId, path, sessionId } = parse(z.object({ projectId: z.string().min(1).max(100), path: z.string().min(1).max(1000), sessionId: z.string().min(1).max(100).optional() }), req.query);
    await store.getProject(projectId);
    // Only a session of this project names a conversation file.
    const own = sessionId ? await store.sessions.find(projectId, sessionId) : undefined;
    return readableFor(store, projectId, ctx.agentDir, path, own?.id);
  });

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
    const toWrite = req.query.sessionId ? await casesToWrite(ctx, pid, req.query.sessionId) : undefined;
    return {
      project,
      selectedDevice: selected ?? null,
      // Which app is under test follows the device: the Android package on Android, the bundle ID on an iPhone.
      ...(platform ? { selectedDevicePlatform: platform, appUnderTest: appIdFor(project, platform) ?? `not set — ask me for the ${platform === 'ios' ? 'iOS bundle ID' : 'Android package'}` } : {}),
      devices,
      documents: docs.map((d) => ({ name: d.name, kind: d.kind, ...agentViewPaths(store, d), sizeKb: Math.round(d.size / 1024) })),
      testCaseCoverage: testCaseCoverage(cases),
      // The titles the user approved that have no case yet, by module.
      ...(toWrite ? { casesToWrite: toWrite } : {}),
      testCases: cases.length <= 200
        ? cases.map((c) => ({ code: c.code, module: c.module, type: c.type, title: c.title, priority: c.priority, status: c.status }))
        : `${cases.length} cases: read them with get_test_cases (by module or codes); counts are in testCaseCoverage.`,
      scripts: scripts.map((s) => ({ scriptId: s.id, name: s.name, version: s.version, entry: s.entry, files: Object.keys(s.files), covers: s.covers })),
      recentRuns: runs.slice(0, 5).map((r) => ({ runId: r.id, script: r.scriptName, status: r.status, passed: r.tests.filter((t) => t.status === 'passed').length, total: r.tests.length })),
      openBugs: bugs.filter((b) => b.status !== 'closed').map((b) => ({
        bugId: b.id, title: b.title, severity: b.severity, status: b.status, surface: bugSurface(b, project),
        ...(bugCaseCodes(b).length ? { testCaseCode: bugCaseCodes(b).join(', ') } : {}), ...(b.reproducibility ? { reproducibility: b.reproducibility } : {}),
        // A common bug: the screens it was already seen on, so the agent does not report them again.
        ...(isCommonBug(b) ? { places: b.places!.map((x) => placeLabel(x, project)) } : {}),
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
   *
   * When it looks like a bug that is already there, nothing is saved: the answer is a `text` that asks the agent to
   * say whether it is the same problem (`sameAs`: it becomes another place of that bug) or not (`differs`).
   */
  app.post('/api/v1/mcp/bug', async (req) => {
    const PRI = z.enum(['Critical', 'High', 'Medium', 'Low']);
    const b = parse(z.object({
      projectId: z.string(),
      sessionId: z.string(),
      deviceId: z.string().optional(),
      surface: z.enum(['app', 'web']).optional(),
      /** Web: the portal the bug is on (a tab key or name); else the one the agent used last. */
      tab: z.string().max(80).optional(),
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
      /** The bug this is the same problem as: the finding becomes another place of it. */
      sameAs: z.string().trim().min(1).max(80).optional(),
      /** With sameAs: a title that fits every place. */
      commonTitle: z.string().trim().min(1).max(LIMITS.title).optional(),
      /** Why it is not the same problem as the bugs that look like it. */
      differs: z.string().trim().min(1).max(1000).optional(),
    }), req.body);
    agents.bind(b.sessionId, b.projectId);
    const { sessionId, sameAs, differs, commonTitle, ...input } = b;
    refuseEnvironmentBug(input);
    const project = await store.getProject(b.projectId);
    const surface = project.platform === 'web' || b.surface === 'web' ? 'web' : 'app';

    const seen = new Set((await store.bugs.list(b.projectId)).map((x) => x.id));
    let common = sameAs ? await sameBug(ctx, project, sameAs, surface) : undefined;
    if (common) {
      const portal = surface === 'web' ? resolvePortal(project, b.tab, { sessionId })?.key : undefined;
      const known = knownPlace(common, { module: b.module, portal });
      if (known) {
        const open = common.status === 'closed' ? await reopenBug(ctx, project, common.id) : common;
        return { text: `${open.id} already lists this screen (${placeLabel(known, project)})${common.status === 'closed' ? ': it was closed and is open again' : ', so nothing was added'}. If it is another screen, report it again with that screen's name in \`module\`. Otherwise carry on testing.` };
      }
    } else if (!differs) {
      const like = await likelySame(ctx, project, b, surface);
      if (like.length) return { text: likelySameText(project, like) };
    }

    const draft = await prepareBugDraft(ctx, { ...input, sessionId });
    const autoSave = (await ctx.settings.get()).autoSaveBugs;
    return store.lock.run(bugLock(b.projectId), async () => {
      // Another agent may have saved the same problem, or a place of it, while this one's screen was captured.
      if (common) common = await sameBug(ctx, project, common.id, surface);
      else if (!differs) {
        const like = (await likelySame(ctx, project, b, surface)).filter((x) => !seen.has(x.id));
        if (like.length) return { text: likelySameText(project, like) };
      }
      const q = agents.questions.ask({
        sessionId, kind: 'bug', allowFreeText: true,
        header: common ? 'Common bug: another place' : `${draft.category} bug found`, question: draft.title,
        bug: {
          ...draft, deviceId: b.surface === 'web' ? undefined : b.deviceId,
          ...(common ? { sameAs: { bugId: common.id, title: common.title, places: (common.places?.length || 1) + 1 }, ...(commonTitle ? { commonTitle } : {}) } : {}),
        },
      });
      if (autoSave) await answerBug(q, BUG_ACTIONS.save);
      return { questionId: q.id };
    });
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
