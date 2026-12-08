import { mobileKind, appIds, groupByComponent, insightReportId, insightVersion, projectUrls, sortInsights, type Artifact, type Insight, type InsightReport, type Project } from '@mobpilot/shared';
import type { Store } from '@mobpilot/store';
import type { ImageSource } from './bug-report';

/** Everything a Product insights report shows: one version of the review. */
export interface InsightsReportData {
  project: Project;
  version: number;
  /** This version's findings the team has not rejected, in backlog order. */
  insights: Insight[];
  rejected: number;
  report?: InsightReport;
  artifacts: Map<string, Artifact>;
  generatedAt: Date;
}

export async function collectInsightsData(store: Store, projectId: string, generatedAt = new Date(), version?: number): Promise<InsightsReportData> {
  const project = await store.getProject(projectId);
  const v = version ?? project.insightsVersion ?? 1;
  const all = (await store.insights.list(projectId)).filter((i) => insightVersion(i) === v);
  const report = (await store.insightReports.find(projectId, insightReportId(v))) ?? (v === 1 ? await store.insightReports.find(projectId, 'report') : undefined);
  const artifacts = new Map((await store.artifacts.list(projectId)).map((a) => [a.id, a]));
  const kept = all.filter((i) => i.decision !== 'rejected');
  return { project, version: v, insights: sortInsights(kept), rejected: all.length - kept.length, report, artifacts, generatedAt };
}

/** What was reviewed, in words: the site URL(s) or the app package. */
export function reviewTarget(p: Project): string {
  return p.platform === 'web' ? projectUrls(p).map((u) => u.url).join(', ') || '(no URL)' : `${mobileKind(p)} app ${appIds(p).join(', ')}`.trim();
}

/** EV-001… in order of first use (current screens, then "after" pictures), one stable reference per screenshot. */
export function evidenceIds(insights: Insight[]): Map<string, string> {
  const ids = new Map<string, string>();
  for (const i of insights) for (const a of [...(i.evidence ?? []), ...(i.conceptEvidence ?? [])]) if (!ids.has(a)) ids.set(a, `EV-${String(ids.size + 1).padStart(3, '0')}`);
  return ids;
}

/** Counts for the summary; they match the IDs listed in the report. */
export function insightCounts(d: Pick<InsightsReportData, 'insights'>): { recommendations: number; byPriority: Record<string, number>; quickWins: number; defects: number; clarifications: number } {
  const r = d.insights.filter((i) => i.kind === 'recommendation');
  const byPriority: Record<string, number> = { P1: 0, P2: 0, P3: 0, Discovery: 0 };
  for (const i of r) if (i.priority) byPriority[i.priority] = (byPriority[i.priority] ?? 0) + 1;
  return {
    recommendations: r.length, byPriority, quickWins: r.filter((i) => i.quickWin).length,
    defects: d.insights.filter((i) => i.kind === 'defect').length, clarifications: d.insights.filter((i) => i.kind === 'clarification').length,
  };
}

/** The four things every suggestion answers. Older findings fall back to their detailed fields. */
export function simpleView(i: Insight): { now: string; why: string; change: string; after: string } {
  return {
    now: i.currentBehavior?.trim() ?? '',
    why: i.userProblem?.trim() ?? '',
    change: i.suggestion?.trim() ?? '',
    after: (i.expectedResult ?? i.expectedBenefit ?? '').trim(),
  };
}

const meta = (i: Insight): string => [
  i.priority, i.quickWin ? 'Quick win' : '', i.impact ? `Impact ${i.impact}` : '', i.effort && i.effort !== 'Unknown' ? `Effort ${i.effort}` : '',
  [i.role, i.module, i.screen].filter(Boolean).join(' / '),
].filter(Boolean).join(' · ');

// ─── Markdown ──────────────────────────────────────────────────────────────

const mdList = (items: string[] | undefined, empty = '- None'): string => (items?.length ? items.map((x) => `- ${x}`).join('\n') : empty);

export function insightsMarkdown(d: InsightsReportData): string {
  const c = insightCounts(d);
  const ev = evidenceIds(d.insights);
  const refs = (ids?: string[]) => (ids ?? []).map((a) => ev.get(a)).filter(Boolean).join(', ');
  const r = d.report;
  const recs = d.insights.filter((i) => i.kind === 'recommendation');
  const defects = d.insights.filter((i) => i.kind === 'defect');
  const clar = d.insights.filter((i) => i.kind === 'clarification');
  const out: string[] = [];
  out.push(`# Product insights: ${d.project.name} (version ${d.version})`, '',
    `${reviewTarget(d.project)} · ${d.project.env} · ${d.generatedAt.toISOString().slice(0, 16).replace('T', ' ')} UTC`, '',
    '_Expert review by MobPilot\'s agent using the product as real users would; not validated customer research. "After" pictures are proposed concepts, not implemented._', '');

  out.push('## Summary', '', r?.summary?.trim() || '_The agent has not written the summary yet._', '',
    `**${c.recommendations} suggestions** (P1 ${c.byPriority.P1}, P2 ${c.byPriority.P2}, P3 ${c.byPriority.P3}, Discovery ${c.byPriority.Discovery}; ${c.quickWins} quick wins), `
    + `**${c.defects} defect candidates**, **${c.clarifications} clarifications**.${d.rejected ? ` ${d.rejected} finding(s) marked Rejected by the team are left out.` : ''}`, '');
  if (recs.length) out.push('**At a glance**', '', ...recs.map((i) => `- ${i.code} · ${i.title}${i.priority ? ` (${i.priority}${i.quickWin ? ', quick win' : ''})` : ''}`), '');

  out.push('## Suggestions by component', '');
  if (!recs.length) out.push('_No suggestions saved._', '');
  for (const g of groupByComponent(recs)) {
    out.push(`### ${g.component}`, '');
    for (const i of g.items) {
      const s = simpleView(i);
      out.push(`#### ${i.code} · ${i.title}`, '', `_${meta(i) || 'No priority set'}_`, '');
      if (s.now) out.push(`**What we see now:** ${s.now}`, '');
      if (s.why) out.push(`**Why change it:** ${s.why}`, '');
      if (s.change) out.push(`**Suggested improvement:** ${s.change}`, '');
      if (s.after) out.push(`**After the change:** ${s.after}`, '');
      if (i.proposedFlow?.trim()) out.push(`**Proposed layout:** ${i.proposedFlow.trim()}`, '');
      const now = refs(i.evidence), after = refs(i.conceptEvidence);
      if (now || after) out.push(`**Screens:** ${[now ? `now ${now}` : '', after ? `after (proposed concept, not implemented) ${after}` : ''].filter(Boolean).join(' · ')}`, '');
    }
  }

  out.push('## Defect candidates (to verify, not confirmed)', '');
  if (!defects.length) out.push('_None._', '');
  for (const i of defects) {
    out.push(`### ${i.code} · ${i.title}`, '', ...(i.steps?.length ? ['**Steps:**', ...i.steps.map((s, n) => `${n + 1}. ${s}`), ''] : []),
      `**Expected:** ${i.expected?.trim() || 'Not stated'}`, '', `**Actual:** ${i.currentBehavior}`, '', ...(refs(i.evidence) ? [`**Screens:** ${refs(i.evidence)}`, ''] : []));
  }

  out.push('## Questions for the team', '', clar.length ? clar.map((i) => `- **${i.code}** ${i.title}: ${i.currentBehavior}`).join('\n') : '_None._', '');

  out.push('## What was covered', '');
  if (r?.coverage.length) out.push(...r.coverage.map((x) => `- ${x.area}: ${x.status}${x.note ? ` (${x.note})` : ''}`), '');
  else out.push('_No coverage saved._', '');
  if (r?.strengths.length) out.push('**Worth keeping**', '', mdList(r.strengths), '');
  if (r?.limitations.length) out.push('**Limits of this review**', '', mdList(r.limitations), '');
  if (r?.method?.trim()) out.push('**How it was reviewed**', '', r.method.trim(), '');

  if (ev.size) {
    out.push('## Screenshots', '', ...[...ev].map(([art, id]) => `- ${id}: ${d.artifacts.get(art)?.label ?? art} (${art}), used by ${d.insights.filter((i) => [...(i.evidence ?? []), ...(i.conceptEvidence ?? [])].includes(art)).map((i) => i.code).join(', ')}`),
      '', '_The pictures themselves are in the PDF export and in MobPilot._', '');
  }
  return `${out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;
}

// ─── HTML (for the PDF) ───────────────────────────────────────────────────

const esc = (s: string | undefined): string => (s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));
const para = (s: string): string => esc(s).replace(/\n/g, '<br>');
const PRIORITY_CLASS: Record<string, string> = { P1: 'p1', P2: 'p2', P3: 'p3', Discovery: 'pd' };

export async function renderInsightsHtml(d: InsightsReportData, imageSrc: ImageSource): Promise<string> {
  const c = insightCounts(d);
  const ev = evidenceIds(d.insights);
  const r = d.report;
  const shots = new Map<string, string>();
  for (const art of ev.keys()) {
    const a = d.artifacts.get(art);
    const src = a ? await imageSrc(a).catch(() => undefined) : undefined;
    if (src) shots.set(art, src);
  }
  const figure = (a: string) => (shots.has(a)
    ? `<figure><img src="${shots.get(a)}" alt=""><figcaption>${esc(ev.get(a))}</figcaption></figure>`
    : `<p class="muted">${esc(ev.get(a))}: screenshot not found</p>`);
  const pics = (title: string, ids: string[] | undefined, cls = '') => (ids?.length ? `<div class="col ${cls}"><div class="cap">${title}</div>${ids.map(figure).join('')}</div>` : '');
  const block = (label: string, body: string) => (body ? `<div class="row"><div class="lbl">${label}</div><div>${para(body)}</div></div>` : '');
  const badge = (p?: string) => (p ? `<span class="pill ${PRIORITY_CLASS[p] ?? ''}">${esc(p)}</span>` : '');

  const recs = d.insights.filter((i) => i.kind === 'recommendation');
  const defects = d.insights.filter((i) => i.kind === 'defect');
  const clar = d.insights.filter((i) => i.kind === 'clarification');
  const card = (i: Insight) => {
    const s = simpleView(i);
    const images = pics('Now', i.evidence) + pics('After the change · proposed concept, not implemented', i.conceptEvidence, 'after');
    return `<section class="card">
  <div class="head">${badge(i.priority)}${i.quickWin ? '<span class="pill qw">Quick win</span>' : ''}<span class="code">${esc(i.code)}</span></div>
  <h3>${esc(i.title)}</h3>
  ${[i.role, i.module, i.screen].filter(Boolean).length ? `<div class="muted small">${esc([i.role, i.module, i.screen].filter(Boolean).join(' / '))}</div>` : ''}
  ${block('What we see now', s.now)}${block('Why change it', s.why)}${block('Suggested improvement', s.change)}${block('After the change', s.after)}${block('Proposed layout', i.proposedFlow?.trim() ?? '')}
  ${images ? `<div class="pics">${images}</div>` : ''}
</section>`;
  };

  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(d.project.name)} — Product insights v${d.version}</title>
<style>
  @page { size: A4; margin: 15mm 14mm 18mm; }
  body { font-family: "Segoe UI", Arial, sans-serif; color: #1b1f2a; font-size: 10.5pt; line-height: 1.5; }
  .kicker { color: #0b9ab8; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; font-size: 8.5pt; }
  h1 { font-size: 22pt; margin: 1mm 0 2mm; } h2 { font-size: 13.5pt; margin: 9mm 0 3mm; break-after: avoid; }
  h3 { font-size: 12pt; margin: 1.5mm 0 1mm; } .muted { color: #6b7385; } .small { font-size: 9pt; }
  .stats { display: flex; gap: 3mm; margin: 5mm 0; } .stat { flex: 1; border: 1px solid #e3e6ee; border-radius: 8px; padding: 2.5mm 3mm; }
  .stat b { display: block; font-size: 16pt; } .stat span { color: #6b7385; font-size: 8.5pt; }
  .note { background: #f4fbfd; border-left: 3px solid #0bb4d6; border-radius: 4px; padding: 3mm 4mm; }
  .card { border: 1px solid #e3e6ee; border-radius: 10px; padding: 4mm 4.5mm; margin: 0 0 4.5mm; break-inside: avoid-page; }
  .head { display: flex; gap: 2mm; align-items: center; } .code { margin-left: auto; color: #6b7385; font-size: 9pt; font-family: Consolas, monospace; }
  .row { display: grid; grid-template-columns: 38mm 1fr; gap: 3mm; padding: 1.6mm 0; border-top: 1px solid #f0f2f6; }
  .lbl { color: #4a5268; font-weight: 600; font-size: 9.5pt; }
  .pics { display: flex; gap: 4mm; margin-top: 3mm; } .col { flex: 1; } .col:only-child { flex: 0 0 50%; } .cap { font-size: 8.5pt; font-weight: 600; color: #4a5268; margin-bottom: 1mm; }
  .after .cap { color: #b0329b; } figure { margin: 0 0 2mm; } img { width: 100%; border: 1px solid #e3e6ee; border-radius: 5px; } .after img { border-color: #e9a6dd; }
  figcaption { font-size: 8pt; color: #6b7385; }
  .pill { display: inline-block; border-radius: 99px; padding: 0 2.4mm; font-size: 8.5pt; font-weight: 700; background: #eef0f6; color: #4a5268; }
  .p1 { background: #ffe1e6; color: #b3123a; } .p2 { background: #fff0d4; color: #8a5300; } .p3 { background: #dff5fb; color: #08708a; } .pd { background: #f3e5ff; color: #7a2fc0; } .qw { background: #ddfbe9; color: #127a42; }
  ul { margin: 0; padding-left: 5mm; } li { margin: .6mm 0; }
  .comp { font-size: 12.5pt; color: #0b7d96; margin: 6mm 0 2.5mm; padding-bottom: 1mm; border-bottom: 2px solid #c9eef6; break-after: avoid; }
</style></head><body>
<div class="kicker">Product insights · version ${d.version}</div>
<h1>${esc(d.project.name)}</h1>
<div class="muted">${esc(reviewTarget(d.project))} · ${esc(d.project.env)} · ${esc(d.generatedAt.toISOString().slice(0, 16).replace('T', ' '))} UTC<br>
Expert review using the product as real users would; not validated customer research. "After" pictures are proposed concepts, not implemented.</div>
<div class="stats">
  <div class="stat"><b>${c.recommendations}</b><span>Suggestions</span></div>
  <div class="stat"><b>${c.byPriority.P1}</b><span>P1 · do first</span></div>
  <div class="stat"><b>${c.quickWins}</b><span>Quick wins</span></div>
  <div class="stat"><b>${c.defects}</b><span>Defect candidates</span></div>
  <div class="stat"><b>${c.clarifications}</b><span>Questions</span></div>
</div>
<h2>Summary</h2><div class="note">${para(r?.summary?.trim() || 'The agent has not written the summary yet.')}</div>
${d.rejected ? `<p class="muted small">${d.rejected} finding(s) marked Rejected by the team are left out.</p>` : ''}
<h2>Suggestions by component</h2>${groupByComponent(recs).map((g) => `<h3 class="comp">${esc(g.component)}</h3>${g.items.map(card).join('')}`).join('') || '<p class="muted">No suggestions saved.</p>'}
<h2>Defect candidates <span class="muted small">to verify, not confirmed</span></h2>${defects.map((i) => `<section class="card"><div class="head"><span class="code">${esc(i.code)}</span></div><h3>${esc(i.title)}</h3>
  ${i.steps?.length ? `<div class="row"><div class="lbl">Steps</div><div><ol>${i.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol></div></div>` : ''}
  ${block('Expected', i.expected ?? '')}${block('Actual', i.currentBehavior)}${pics('Screen', i.evidence) ? `<div class="pics">${pics('Screen', i.evidence)}</div>` : ''}</section>`).join('') || '<p class="muted">None.</p>'}
<h2>Questions for the team</h2>${clar.length ? `<ul>${clar.map((i) => `<li><b>${esc(i.code)}</b> ${esc(i.title)}: ${esc(i.currentBehavior)}</li>`).join('')}</ul>` : '<p class="muted">None.</p>'}
<h2>What was covered</h2>${r?.coverage.length ? `<ul>${r.coverage.map((x) => `<li>${esc(x.area)}: <b>${esc(x.status)}</b>${x.note ? ` <span class="muted">(${esc(x.note)})</span>` : ''}</li>`).join('')}</ul>` : '<p class="muted">No coverage saved.</p>'}
${r?.strengths.length ? `<h3>Worth keeping</h3><ul>${r.strengths.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>` : ''}
${r?.limitations.length ? `<h3>Limits of this review</h3><ul>${r.limitations.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>` : ''}
${r?.method?.trim() ? `<h3>How it was reviewed</h3><p>${para(r.method)}</p>` : ''}
</body></html>`;
}
