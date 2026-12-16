import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import {
  INSIGHT_CLASSIFICATIONS, INSIGHT_PRIORITIES, INSIGHT_SCOPES, LIMITS, insightKindOf, insightReportId, insightVersion, insightVersions, isInsightsReview,
  nextInsightCode, projectUrls, sortInsights, type Insight, type InsightReport, type Project,
} from '@mobpilot/shared';
import { newId, now, type Store } from '@mobpilot/store';
import { closeLiveBrowser, liveBrowser } from '@mobpilot/web-runner';
import type { ServerContext } from '../context';
import { collectInsightsData, insightCounts, insightsMarkdown, renderInsightsHtml } from '../reports/insights-report';
import { HttpError, parse } from '../util';

const text = (max: number) => z.string().trim().max(max).optional();
const ARTIFACT_ID = z.string().regex(/^[\w-]{1,80}$/, 'an artifactId such as art_abc123');

export const InsightInput = z.object({
  code: z.string().regex(/^(IMP|BUG-C|CLAR)-\d{1,4}$/, 'IMP-001, BUG-C-001 or CLAR-001').optional(),
  kind: z.enum(['recommendation', 'defect', 'clarification']),
  title: z.string().trim().min(3).max(200),
  classification: z.enum(INSIGHT_CLASSIFICATIONS).optional(),
  platform: text(80), role: text(120), module: text(120), screen: text(200), component: text(120), persona: text(200), userGoal: text(600),
  currentBehavior: z.string().trim().min(1).max(4000),
  userProblem: text(4000), suggestion: text(4000), proposedFlow: text(4000), expectedBenefit: text(2000),
  expectedResult: text(4000),
  scopeAlignment: z.enum(INSIGHT_SCOPES).optional(),
  requirementRefs: z.array(z.string().trim().max(160)).max(20).optional(),
  priority: z.enum(INSIGHT_PRIORITIES).optional(),
  impact: z.enum(['High', 'Medium', 'Low']).optional(),
  reach: z.enum(['Broad', 'Role-specific', 'Limited', 'Unknown']).optional(),
  effort: z.enum(['S', 'M', 'L', 'Unknown']).optional(),
  confidence: z.enum(['High', 'Medium', 'Low']).optional(),
  quickWin: z.boolean().optional(),
  risks: text(3000), validation: text(2000), expected: text(2000),
  acceptanceCriteria: z.array(z.string().trim().min(1).max(600)).max(20).optional(),
  steps: z.array(z.string().trim().min(1).max(600)).max(30).optional(),
  evidence: z.array(ARTIFACT_ID).max(20).optional(),
  conceptEvidence: z.array(ARTIFACT_ID).max(10).optional(),
});

const ReportInput = z.object({
  summary: text(8000), method: text(6000),
  strengths: z.array(z.string().trim().min(1).max(600)).max(40).optional(),
  coverage: z.array(z.object({
    area: z.string().trim().min(1).max(200),
    status: z.enum(['Explored', 'Partially Explored', 'Not Explored', 'Blocked', 'Not Applicable']),
    note: text(600),
  })).max(200).optional(),
  sequence: z.array(z.object({ stage: z.string().trim().min(1).max(120), items: z.array(z.string().trim().min(1).max(300)).max(60) })).max(10).optional(),
  limitations: z.array(z.string().trim().min(1).max(600)).max(40).optional(),
});

const ReviewInput = z.object({
  name: z.string().trim().min(1).max(80),
  platform: z.enum(['web', 'android']),
  url: z.string().trim().url().refine((u) => /^https?:\/\//i.test(u), 'must start with http:// or https://').optional(),
  appPackage: z.string().trim().regex(/^[A-Za-z][\w]*(\.[A-Za-z_][\w]*)+$/, 'must look like com.example.app').optional(),
  iosBundleId: z.string().trim().max(155).regex(/^[A-Za-z0-9][A-Za-z0-9-]*(\.[A-Za-z0-9-]+)+$/, 'must look like com.example.app').optional(),
  deviceId: z.string().max(200).optional(),
  env: z.enum(['Dev', 'UAT', 'Prod']).default('Dev'),
  /** What to look at, roles, test accounts: goes to the agent as "My request". */
  focus: z.string().max(LIMITS.sessionGoal).default(''),
});

/** `?version=2`: one version; missing = the latest. */
const VersionQuery = z.object({ version: z.coerce.number().int().min(1).max(999).optional() });

const slug = (s: string): string => s.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'review';
const fileName = (p: Project, version: number, ext: string, at: Date): string => `${slug(p.name)}-product-insights-v${version}-${at.toISOString().slice(0, 10)}.${ext}`;

/** A version's report; version 1 may still be stored under the id it had before versions existed. */
export async function findInsightReport(store: Store, pid: string, version: number): Promise<InsightReport | undefined> {
  return (await store.insightReports.find(pid, insightReportId(version))) ?? (version === 1 ? store.insightReports.find(pid, 'report') : undefined);
}

/** The goal of a regeneration session: the whole product again, as a new version. */
export function regenerateGoal(version: number, focus: string): string {
  return [
    `Regenerate the suggestions as version ${version}. Test the whole product again from the start, as in the first review: every journey you can reach, with fresh screenshots.`,
    `Save everything you find now as version ${version} (MobPilot files it under this version), including suggestions from version ${version - 1} that still apply.`,
    `Read version ${version - 1} with get_insights(version: ${version - 1}) only to compare: in the report summary say what was fixed, what is still open and what is new.`,
    focus.trim() ? `\nFocus: ${focus.trim()}` : '',
  ].join(' ').trim();
}

export function registerInsightRoutes(app: FastifyInstance, ctx: ServerContext): void {
  const { store, agents } = ctx;
  const review = async (pid: string): Promise<Project> => {
    const p = await store.getProject(pid);
    if (!isInsightsReview(p)) throw new HttpError(400, 'This project is not a Product insights review.');
    return p;
  };
  const current = (p: Project): number => p.insightsVersion ?? 1;

  // ─── Reviews (each is its own project) ──────────────────────────────────

  app.get('/api/v1/insights/reviews', async () => {
    const reviews = (await store.listProjects()).filter(isInsightsReview);
    return Promise.all(reviews.map(async (p) => {
      const sessions = await store.sessions.list(p.id);
      const s = sessions[0];
      const all = await store.insights.list(p.id);
      const counts = insightCounts({ insights: all.filter((i) => i.decision !== 'rejected' && insightVersion(i) === current(p)) });
      return { project: p, version: current(p), counts, session: s ? { id: s.id, status: s.status, live: agents.isLive(s.id), updatedAt: s.updatedAt } : null };
    }));
  });

  app.post('/api/v1/insights/reviews', async (req) => {
    const b = parse(ReviewInput, req.body);
    if (b.platform === 'web' && !b.url) throw new HttpError(400, 'url: enter the website address to review');
    if (b.platform === 'android' && !b.appPackage && !b.iosBundleId) throw new HttpError(400, 'appPackage: choose the app to review');
    const project = await store.createProject({
      name: b.name, platform: b.platform, env: b.env, module: 'GEN', description: b.focus, agentInstructions: '', purpose: 'insights', insightsVersion: 1,
      ...(b.platform === 'web' ? { startUrl: b.url, webUrls: [{ kind: 'web' as const, url: b.url! }] } : { appPackage: b.appPackage, iosBundleId: b.iosBundleId }),
    });
    try {
      const session = await agents.start({ projectId: project.id, mode: 'insights', goal: b.focus, deviceId: b.platform === 'android' ? b.deviceId : undefined, title: `Review of ${b.name}` });
      return { project, session };
    } catch (e) {
      // No half-made review in the list when the agent can't start (e.g. not configured).
      await store.deleteProject(project.id).catch(() => {});
      throw e;
    }
  });

  /** Regenerate: a new version, the whole product reviewed again. Earlier versions stay as they are. */
  app.post<{ Params: { pid: string } }>('/api/v1/insights/reviews/:pid/regenerate', async (req) => {
    const p = await review(req.params.pid);
    const { focus, deviceId } = parse(z.object({ focus: z.string().max(LIMITS.sessionGoal).default(''), deviceId: z.string().max(200).optional() }), req.body);
    const live = (await store.sessions.list(p.id)).find((s) => agents.isLive(s.id) || s.status === 'running' || s.status === 'waiting');
    if (live && agents.isLive(live.id)) throw new HttpError(409, 'The agent is still working on this review. Stop it or let it finish, then regenerate.');
    const version = current(p) + 1;
    const updated = await store.updateProject(p.id, { insightsVersion: version });
    try {
      const session = await agents.start({
        projectId: p.id, mode: 'insights', goal: regenerateGoal(version, focus), title: `Review of ${p.name} · version ${version}`,
        deviceId: p.platform === 'android' ? deviceId : undefined,
      });
      return { project: updated, session, version };
    } catch (e) {
      await store.updateProject(p.id, { insightsVersion: current(p) }).catch(() => {});
      throw e;
    }
  });

  app.delete<{ Params: { pid: string } }>('/api/v1/insights/reviews/:pid', async (req) => {
    await review(req.params.pid);
    for (const s of await store.sessions.list(req.params.pid)) await agents.stop(req.params.pid, s.id).catch(() => {});
    await closeLiveBrowser(req.params.pid);
    await store.deleteProject(req.params.pid);
    ctx.memory.any?.forgetAll(req.params.pid);
    return { deleted: true };
  });

  // ─── Findings ───────────────────────────────────────────────────────────

  app.get<{ Params: { pid: string } }>('/api/v1/projects/:pid/insights', async (req) => {
    const { version } = parse(VersionQuery, req.query ?? {});
    const all = await store.insights.list(req.params.pid);
    return sortInsights(version ? all.filter((i) => insightVersion(i) === version) : all);
  });

  /** The agent saves findings (save_insights) into the review's current version: new ones get the next code, a known code is updated. */
  app.post<{ Params: { pid: string } }>('/api/v1/projects/:pid/insights', async (req) => {
    const pid = req.params.pid;
    const version = current(await review(pid));
    const { insights } = parse(z.object({ insights: z.array(InsightInput).min(1).max(30) }), req.body);
    const known = new Set((await store.artifacts.list(pid)).map((a) => a.id));
    return store.lock.run(`insights/${pid}`, async () => {
      const list = (await store.insights.list(pid)).filter((i) => insightVersion(i) === version);
      const saved: { code: string; title: string }[] = [];
      const unknownEvidence: string[] = [];
      const keep = (ids?: string[]) => (ids ?? []).filter((a) => known.has(a) || (unknownEvidence.push(a), false));
      for (const input of insights) {
        if (input.code && insightKindOf(input.code) !== input.kind) throw new HttpError(400, `${input.code}: the code does not match kind "${input.kind}" (IMP- recommendation, BUG-C- defect, CLAR- clarification)`);
        const existing = input.code ? list.find((i) => i.code === input.code) : undefined;
        // Pictures not sent again are kept: re-saving a suggestion to fix its text must not drop its images.
        const evidence = input.evidence ? keep(input.evidence) : existing?.evidence ?? [];
        const conceptEvidence = input.conceptEvidence ? keep(input.conceptEvidence) : existing?.conceptEvidence ?? [];
        const ts = now();
        const value: Insight = existing
          ? { ...existing, ...input, code: existing.code, evidence, conceptEvidence, version, updatedAt: ts }
          : { ...input, id: newId('ins'), projectId: pid, code: input.code ?? nextInsightCode(input.kind, list), evidence, conceptEvidence, version, decision: 'open', createdAt: ts, updatedAt: ts } as Insight;
        await store.insights.put(value);
        if (!existing) list.push(value); else list[list.indexOf(existing)] = value;
        saved.push({ code: value.code, title: value.title });
      }
      // Every improvement shows its "after" picture: name the ones still without one, so the agent draws them.
      const missingAfter = list.filter((i) => i.kind === 'recommendation' && !i.conceptEvidence?.length).map((i) => i.code);
      return {
        saved, version, missingAfter,
        ...(unknownEvidence.length ? { unknownEvidence, note: 'These evidence ids are not screenshots of this review and were left out. Use the artifactId the screenshot tool returned.' } : {}),
      };
    });
  });

  /**
   * The "after" picture of a suggestion: a redesign drawn as HTML/CSS, rendered with scripts off and no
   * requests except the reviewed site's own images, fonts and styles. With a code, it is attached to that suggestion.
   */
  app.post<{ Params: { pid: string } }>('/api/v1/projects/:pid/insights/concept', async (req) => {
    const p = await review(req.params.pid);
    const b = parse(z.object({
      html: z.string().min(1).max(80_000),
      css: z.string().max(40_000).optional(),
      width: z.number().int().min(320).max(1920).default(1280),
      height: z.number().int().min(200).max(4000).optional(),
      label: z.string().trim().max(160).optional(),
      code: z.string().regex(/^IMP-\d{1,4}$/, 'the code of a suggestion, e.g. IMP-003').optional(),
    }), req.body);
    const version = current(p);
    const target = b.code ? (await store.insights.list(p.id)).find((i) => i.code === b.code && insightVersion(i) === version) : undefined;
    if (b.code && !target) throw new HttpError(404, `${b.code} is not a suggestion of version ${version}: save it with save_insights first`);
    const allowOrigins = [...new Set(projectUrls(p).flatMap((u) => { try { return [new URL(u.url).origin]; } catch { return []; } }))];
    const png = await liveBrowser(p.id).renderConcept({ html: b.html, css: b.css, width: b.width, height: b.height, allowOrigins });
    const label = `Proposed concept — not implemented${b.label ? `: ${b.label}` : ''}${b.width < 600 ? ` (${b.width}px wide)` : ''}`;
    const artifact = await store.saveArtifact(p.id, 'screenshot', png, { ext: 'png', mime: 'image/png', label });
    if (target) {
      await store.lock.run(`insights/${p.id}`, () => store.insights.update(p.id, target.id, (i) => ({ ...i, conceptEvidence: [...(i.conceptEvidence ?? []), artifact.id].slice(-10), updatedAt: now() })));
    }
    return { artifact, base64: png.toString('base64'), attachedTo: target?.code ?? null };
  });

  /** The team's call on a finding; rejected ones are left out of the report. */
  app.patch<{ Params: { pid: string; id: string } }>('/api/v1/projects/:pid/insights/:id', async (req) => {
    const { decision } = parse(z.object({ decision: z.enum(['open', 'accepted', 'rejected']) }), req.body);
    return store.insights.update(req.params.pid, req.params.id, (i) => ({ ...i, decision }));
  });

  app.delete<{ Params: { pid: string; id: string } }>('/api/v1/projects/:pid/insights/:id', async (req) => {
    await store.insights.remove(req.params.pid, req.params.id);
    return { deleted: true };
  });

  /** Versions with findings or a report, newest first. */
  app.get<{ Params: { pid: string } }>('/api/v1/projects/:pid/insights/versions', async (req) => {
    const p = await review(req.params.pid);
    return { current: current(p), versions: insightVersions(await store.insights.list(p.id), current(p)) };
  });

  // ─── Report ─────────────────────────────────────────────────────────────

  app.get<{ Params: { pid: string } }>('/api/v1/projects/:pid/insights/report', async (req) => {
    const p = await review(req.params.pid);
    const { version } = parse(VersionQuery, req.query ?? {});
    return (await findInsightReport(store, p.id, version ?? current(p))) ?? null;
  });

  /** The agent writes the report of the current version (save_insight_report); fields not sent are kept. */
  app.put<{ Params: { pid: string } }>('/api/v1/projects/:pid/insights/report', async (req) => {
    const pid = req.params.pid;
    const version = current(await review(pid));
    const patch = parse(ReportInput, req.body);
    return store.lock.run(`insight-report/${pid}`, async () => {
      const cur = await findInsightReport(store, pid, version);
      const ts = now();
      const next: InsightReport = {
        projectId: pid, summary: '', method: '', strengths: [], coverage: [], sequence: [], limitations: [], createdAt: ts,
        ...cur, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)), id: insightReportId(version), version, updatedAt: ts,
      };
      return store.insightReports.put(next);
    });
  });

  const download = (reply: FastifyReply, type: string, name: string, body: string | Buffer) => reply
    .header('content-type', type)
    .header('content-disposition', `attachment; filename="${name}"`)
    .header('x-content-type-options', 'nosniff')
    .send(body);
  const exportData = async (pid: string, query: unknown) => {
    const p = await review(pid);
    const { version } = parse(VersionQuery, query ?? {});
    return collectInsightsData(store, p.id, new Date(), version ?? current(p));
  };

  app.get<{ Params: { pid: string } }>('/api/v1/projects/:pid/insights/report.md', async (req, reply) => {
    const data = await exportData(req.params.pid, req.query);
    return download(reply, 'text/markdown; charset=utf-8', fileName(data.project, data.version, 'md', data.generatedAt), insightsMarkdown(data));
  });

  app.get<{ Params: { pid: string } }>('/api/v1/projects/:pid/insights/report.pdf', async (req, reply) => {
    if (!ctx.pdf) throw new HttpError(503, 'PDF export is available in the MobPilot desktop app.');
    const pdf = ctx.pdf;
    const data = await exportData(req.params.pid, req.query);
    const html = await renderInsightsHtml(data, (a) => pdf.image(store.artifactPath(a)));
    const out = await pdf.render(html, { footer: `${data.project.name} · Product insights · version ${data.version}` });
    return download(reply, 'application/pdf', fileName(data.project, data.version, 'pdf', data.generatedAt), out);
  });
}
