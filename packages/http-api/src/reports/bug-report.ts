import { mobileKind, appIds, BUG_RETEST_LABEL, bugSurface, isCommonBug, lastRetest, placeLabel, projectUrls, redactSecrets, type Artifact, type Bug, type BugPlace, type BugStatus, type Project, type Surface } from '@mobpilot/shared';
import type { Store } from '@mobpilot/store';

/**
 * Bug report in the classic bug-sheet format: a short cover with a summary, then one
 * table per bug with Bug ID, Title, Priority, Steps to reproduce, Expected result,
 * Actual result and Evidence. One project, or every project grouped by project.
 * Built only from persisted records; nothing is inferred or invented. All text is
 * HTML-escaped (bug fields can contain text copied from the app under test) and
 * secrets are redacted.
 */

const SEVERITY_ORDER = ['Critical', 'High', 'Medium', 'Low'] as const;
const PRIORITY_ORDER = ['Critical', 'High', 'Medium', 'Low'] as const;

export interface BugReportData {
  project: Project;
  bugs: Bug[];
  artifacts: Map<string, Artifact>;
  app?: { packageName?: string; versionName?: string; versionCode?: number };
  generatedAt: Date;
  /** Only the app's or only the web side's bugs (Android project with a web side). */
  surface?: Surface;
}

/** Turns a screenshot artifact into an <img src> (a data URI). */
export type ImageSource = (artifact: Artifact) => Promise<string | undefined>;

export async function collectBugReportData(store: Store, projectId: string, generatedAt = new Date(), surface?: Surface): Promise<BugReportData> {
  const [project, bugs, artifacts, audits] = await Promise.all([
    store.getProject(projectId), store.bugs.list(projectId), store.artifacts.list(projectId), store.audits.list(projectId),
  ]);
  const app = audits[0]?.app;
  return {
    project,
    bugs: surface ? bugs.filter((b) => bugSurface(b, project) === surface) : bugs,
    ...(surface ? { surface } : {}),
    artifacts: new Map(artifacts.map((a) => [a.id, a])),
    app: app ? { packageName: app.packageName, versionName: app.versionName, versionCode: app.versionCode } : undefined,
    generatedAt,
  };
}

/** Every project, most bugs first (projects without bugs are listed on the cover only). */
export async function collectAllBugReportData(store: Store, generatedAt = new Date()): Promise<BugReportData[]> {
  const projects = await store.listProjects();
  const groups = await Promise.all(projects.map((p) => collectBugReportData(store, p.id, generatedAt)));
  return groups.sort((a, b) => b.bugs.length - a.bugs.length || a.project.name.localeCompare(b.project.name));
}

export const esc = (s: unknown): string => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const rank = (order: readonly string[], v?: string): number => { const i = order.indexOf(v ?? ''); return i < 0 ? order.length : i; };

/** "[Checkout] Total ignores…" → { module: 'Checkout', title: 'Total ignores…' } */
export function splitModule(title: string): { module: string; title: string } {
  const m = /^\s*\[([^\]]{1,60})\]\s*(.*)$/.exec(title);
  return m ? { module: m[1]!.trim(), title: m[2]!.trim() || title } : { module: '—', title };
}

/** Bugs in report order (priority, then severity, then oldest first) with stable BUG-NNN ids by creation order. */
export function orderBugs(bugs: Bug[]): { bug: Bug; ref: string }[] {
  const byCreated = [...bugs].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const refs = new Map(byCreated.map((b, i) => [b.id, `BUG-${String(i + 1).padStart(3, '0')}`]));
  return [...bugs]
    .sort((a, b) => rank(PRIORITY_ORDER, a.priority) - rank(PRIORITY_ORDER, b.priority)
      || rank(SEVERITY_ORDER, a.severity) - rank(SEVERITY_ORDER, b.severity)
      || a.createdAt.localeCompare(b.createdAt))
    .map((bug) => ({ bug, ref: refs.get(bug.id)! }));
}

export const fmtDate = (d: Date): string => d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

const pill = (v?: string): string => v ? `<span class="pill p-${esc(v.toLowerCase())}">${esc(v)}</span>` : '<span class="muted">Not set</span>';

const STATUS_LABEL: Record<BugStatus, string> = { open: 'Open', filed: 'Filed', closed: 'Closed' };
const statusPill = (s: BugStatus): string => `<span class="pill s-${esc(s)}">${esc(STATUS_LABEL[s] ?? s)}</span>`;

/** The bug's status and, when it was retested, the latest retest: a closed bug says why it is closed. */
function statusCell(bug: Bug): string {
  const r = lastRetest(bug);
  if (!r) return statusPill(bug.status);
  const when = fmtDate(new Date(r.at));
  // A common bug is retested place by place: say which one this was.
  const place = isCommonBug(bug) ? bug.places!.find((x) => x.id === r.placeId) ?? bug.places![0] : undefined;
  return `${statusPill(bug.status)} <span class="retest">Retest ${esc(when)}${place?.module ? `, ${esc(place.module)}` : ''}: ${esc(BUG_RETEST_LABEL[r.result])}, checked ${r.attempts} time${r.attempts === 1 ? '' : 's'}</span>`
    + (r.note ? `<div class="retest-note">${esc(redactSecrets(r.note))}</div>` : '');
}

/** Report copies never carry passwords, OTPs or keys; the stored bug keeps the original text. */
function redactBug(b: Bug): Bug {
  const r = (s?: string): string | undefined => (s === undefined ? s : redactSecrets(s));
  return {
    ...b, title: r(b.title)!, description: r(b.description), preconditions: r(b.preconditions), testData: r(b.testData),
    steps: b.steps.map((s) => redactSecrets(s)), expected: r(b.expected)!, actual: r(b.actual)!, environment: r(b.environment)!, note: r(b.note),
    ...(b.places ? { places: b.places.map((x) => ({ ...x, ...(x.note ? { note: redactSecrets(x.note) } : {}) })) } : {}),
  };
}

export const isHighlighted = (a: Artifact): boolean => /highlight/i.test(a.label ?? '');

// ─── Automatic layout ────────────────────────────────────────────────────────
// A4 with 15/17 mm margins leaves ~265 mm per page. The text rows of a bug are
// estimated from their length, and the screenshot gets whatever height is left, so
// a bug and its evidence share one page when they can. Screenshots stay readable
// (never below MIN), and when even that doesn't fit, the evidence row moves to the
// next page whole, where it can use the full height.
const PAGE_MM = 258;
const MIN_IMG_MM = 75;
const MAX_IMG_MM = 165;
const CHARS_PER_LINE = 88; // 10pt text in the ~140 mm content column
const LINE_MM = 5.1;

function lines(text: string | undefined, perLine = CHARS_PER_LINE): number {
  if (!text) return 1;
  return text.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / perLine)), 0);
}

/** Estimated height (mm) of everything in a bug sheet except the screenshots. */
export function estimateTextMm(bug: Bug, evidenceNotes: number): number {
  const ROW = 5.5; // cell padding + borders per row
  const pre = (bug.preconditions ? lines(`Precondition: ${bug.preconditions}`) : 0) + (bug.testData ? lines(`Test data: ${bug.testData}`) : 0);
  const steps = bug.steps.reduce((n, s) => n + lines(s, CHARS_PER_LINE - 6), 0) || 1;
  const retest = lastRetest(bug);
  return ROW + LINE_MM // Bug ID
    + ROW + lines(bug.title, 76) * 6 // Title (11pt)
    + ROW + LINE_MM // Priority
    + ROW + LINE_MM + (retest ? lines(retest.note) * LINE_MM : 0) // Status, with the latest retest
    + ROW + (pre + steps) * LINE_MM + (pre ? 2 : 0)
    + ROW + lines(bug.expected) * LINE_MM
    + ROW + lines(bug.actual) * LINE_MM
    + (bug.description ? ROW + lines(bug.description) * LINE_MM : 0)
    + (bug.note ? ROW + lines(bug.note) * LINE_MM : 0)
    + (isCommonBug(bug) ? ROW + LINE_MM + bug.places!.reduce((n, x) => n + lines(`${x.module ?? ''} ${x.note ?? ''}`, CHARS_PER_LINE - 6), 0) * LINE_MM : 0)
    + ROW + 6 /* caption */ + evidenceNotes * 4.2;
}

/** Screenshot height for this bug (mm): what is left of the page, kept readable. */
export function imageHeightMm(bug: Bug, evidenceNotes: number): number {
  const left = PAGE_MM - estimateTextMm(bug, evidenceNotes);
  if (left < MIN_IMG_MM) return MAX_IMG_MM - 20; // evidence will start on a fresh page
  return Math.min(MAX_IMG_MM, Math.floor(left));
}

/** Evidence cell: the screenshot with the problem highlighted (or the first one), further screenshots, other files. */
async function evidenceCell(bug: Bug, artifacts: Map<string, Artifact>, imageSrc: ImageSource): Promise<string> {
  const evidence = bug.attachments.map((id) => artifacts.get(id)).filter((a): a is Artifact => !!a);
  const shots = evidence.filter((a) => a.kind === 'screenshot').sort((a, b) => Number(isHighlighted(b)) - Number(isHighlighted(a)));
  const others = evidence.filter((a) => a.kind !== 'screenshot');
  const missing = bug.attachments.filter((id) => !artifacts.has(id));
  // The un-highlighted original of a highlighted screenshot shows the same screen; reference it instead of repeating it.
  const original = shots[0] && isHighlighted(shots[0]) && shots[1] && !isHighlighted(shots[1]) ? shots[1] : undefined;
  const printed = shots.filter((s) => s !== original);
  const notes = [
    ...(original ? [`Original screenshot without highlight: ${esc(original.id)}`] : []),
    ...others.map((a) => `${esc(a.kind[0]!.toUpperCase() + a.kind.slice(1))}: ${esc(a.file)}`),
    ...missing.map((id) => `${esc(id)}: file no longer available`),
  ];
  const height = imageHeightMm(bug, notes.length);
  // Portrait phone screenshots are limited by height; landscape (web) ones by the cell width.
  const width = printed.length > 1 ? 'calc(50% - 3mm)' : '100%';
  const figures: string[] = [];
  for (const s of printed) {
    const src = await imageSrc(s);
    const caption = isHighlighted(s) ? 'Problem highlighted' : 'Screenshot';
    figures.push(src
      ? `<figure style="max-width:${width}"><img src="${esc(src)}" alt="${esc(caption)}" style="max-height:${height}mm"/><figcaption>${esc(caption)} · ${esc(s.id)}</figcaption></figure>`
      : `<figure class="noimg"><div>Image file not found</div><figcaption>${esc(s.id)}</figcaption></figure>`);
  }
  if (!figures.length && !notes.length) return '<span class="muted">No evidence attached</span>';
  return `${figures.length ? `<div class="shots">${figures.join('')}</div>` : ''}${notes.length ? `<div class="notes">${notes.join('<br>')}</div>` : ''}`;
}

/** A common bug's places, in words: one line each. */
function placesList(bug: Bug, project: Project): string {
  const items = bug.places!.map((x) => {
    const extra = [x.testCaseCode, x.external ? `also filed as ${x.external.id}` : ''].filter(Boolean).join(', ');
    return `<li><b>${esc(placeLabel(x, project))}</b>${x.note ? `: ${esc(x.note)}` : ''}${extra ? ` <span class="muted">(${esc(extra)})</span>` : ''}</li>`;
  });
  return `<div class="pre">The same problem in ${bug.places!.length} places. It is fixed only when every place is fixed.</div><ol>${items.join('')}</ol>`;
}

const PLACES_PER_ROW = 3;

/** The screenshots of a common bug's other places (the first place is the bug's own evidence), three to a row. */
async function placeRows(bug: Bug, project: Project, artifacts: Map<string, Artifact>, imageSrc: ImageSource): Promise<string> {
  const shotOf = (x: BugPlace): Artifact | undefined => x.attachments.map((id) => artifacts.get(id)).filter((a): a is Artifact => a?.kind === 'screenshot')
    .sort((a, b) => Number(isHighlighted(b)) - Number(isHighlighted(a)))[0];
  const rest = bug.places!.map((x, i) => ({ x, n: i + 1, shot: shotOf(x) })).slice(1).filter((p) => p.shot);
  const rows: string[] = [];
  for (let i = 0; i < rest.length; i += PLACES_PER_ROW) {
    const group = rest.slice(i, i + PLACES_PER_ROW);
    const figures = await Promise.all(group.map(async ({ x, n, shot }) => {
      const src = await imageSrc(shot!);
      const caption = `${n}. ${placeLabel(x, project)}`;
      return src
        ? `<figure><img src="${esc(src)}" alt="${esc(caption)}"/><figcaption>${esc(caption)}</figcaption></figure>`
        : `<figure class="noimg"><div>Image file not found</div><figcaption>${esc(caption)}</figcaption></figure>`;
    }));
    const [from, to] = [group[0]!.n, group[group.length - 1]!.n];
    rows.push(`<tr class="ev"><th>${from === to ? `Place ${from}` : `Places ${from} to ${to}`}</th><td><div class="shots places">${figures.join('')}</div></td></tr>`);
  }
  return rows.join('');
}

const version = (d: BugReportData): string =>
  d.app?.versionName ? `${d.app.versionName}${d.app.versionCode !== undefined ? ` (${d.app.versionCode})` : ''}` : 'Not recorded';
const target = (d: BugReportData): string =>
  d.surface === 'web' ? projectUrls(d.project).map((u) => u.url).join(', ')
    : d.project.platform === 'android' ? (appIds(d.project).join(', ') || d.app?.packageName || '') : (d.project.startUrl ?? '');
/** "Web bugs" / "App bugs" for a report limited to one side. */
export const surfaceLabel = (s?: Surface): string => (s === 'web' ? 'Web' : s === 'app' ? 'App' : '');
const priorities = (bugs: Bug[]): (typeof PRIORITY_ORDER)[number][] =>
  PRIORITY_ORDER.filter((p) => p !== 'Critical' || bugs.some((b) => b.priority === 'Critical'));

function totalsBlock(bugs: Bug[]): string {
  const unset = bugs.filter((b) => !b.priority).length;
  return `<div class="totals">
    <div class="total"><div class="n">${bugs.length}</div><div class="k">Total bugs</div></div>
    ${priorities(bugs).map((p) => `<div class="total"><div class="n">${bugs.filter((b) => b.priority === p).length}</div><div class="k">${p} priority</div></div>`).join('')}
    ${unset ? `<div class="total"><div class="n">${unset}</div><div class="k">Priority not set</div></div>` : ''}
  </div>`;
}

interface Group { data: BugReportData; ordered: { bug: Bug; ref: string; label: string; anchor: string }[] }

/** Renders one project's report, or several projects grouped by project when given an array. */
export async function renderBugReportHtml(input: BugReportData | BugReportData[], imageSrc: ImageSource): Promise<string> {
  const many = Array.isArray(input);
  const groups: Group[] = (many ? input : [input]).map((g) => {
    const data = { ...g, bugs: g.bugs.map(redactBug) };
    return {
      data,
      ordered: orderBugs(data.bugs).map(({ bug, ref }) => ({
        bug, ref, label: many ? `${data.project.name} · ${ref}` : ref, anchor: `${data.project.id}-${ref}`,
      })),
    };
  });
  const allBugs = groups.flatMap((g) => g.data.bugs);
  const generatedAt = groups[0]?.data.generatedAt ?? new Date();

  const sheets: string[] = [];
  for (const g of groups) {
    for (const { bug, label, anchor } of g.ordered) {
      const pre = [
        bug.preconditions ? `<div class="pre"><b>Precondition:</b> ${esc(bug.preconditions)}</div>` : '',
        bug.testData ? `<div class="pre"><b>Test data:</b> ${esc(bug.testData)}</div>` : '',
      ].join('');
      sheets.push(`
<section class="bug" id="${esc(anchor)}">
  <table class="sheet">
    <tr><th>Bug ID</th><td class="ref">${esc(label)}</td></tr>
    <tr><th>Title</th><td class="title">${esc(bug.title)}</td></tr>
    <tr><th>Priority</th><td>${pill(bug.priority)}</td></tr>
    <tr><th>Status</th><td>${statusCell(bug)}</td></tr>
    ${bug.description ? `<tr><th>Description</th><td>${esc(bug.description)}</td></tr>` : ''}
    ${isCommonBug(bug) ? `<tr><th>Found in</th><td>${placesList(bug, g.data.project)}</td></tr>` : ''}
    <tr><th>Steps to reproduce</th><td>${pre}${bug.steps.length ? `<ol>${bug.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>` : '<span class="muted">Not recorded</span>'}</td></tr>
    <tr><th>Expected result</th><td>${esc(bug.expected) || '<span class="muted">Not recorded</span>'}</td></tr>
    <tr><th>Actual result</th><td>${esc(bug.actual) || '<span class="muted">Not recorded</span>'}</td></tr>
    <tr class="ev"><th>Evidence</th><td>${await evidenceCell(bug, g.data.artifacts, imageSrc)}</td></tr>
    ${isCommonBug(bug) ? await placeRows(bug, g.data.project, g.data.artifacts, imageSrc) : ''}
    ${bug.note ? `<tr><th>Note</th><td class="note">${esc(bug.note)}</td></tr>` : ''}
  </table>
</section>`);
    }
  }

  const summaryRows = (g: Group): string => g.ordered.map(({ bug, ref, anchor }) =>
    `<tr><td class="nowrap"><a href="#${esc(anchor)}">${esc(ref)}</a></td><td>${esc(bug.title)}${isCommonBug(bug) ? ` <span class="muted">(${bug.places!.length} places)</span>` : ''}</td><td>${pill(bug.priority)}</td><td>${statusPill(bug.status)}</td></tr>`).join('');

  let cover: string;
  if (!many) {
    const d = groups[0]!.data;
    const devices = [...new Set(d.bugs.map((b) => b.environment).filter(Boolean))];
    cover = `
  <div class="kicker">${d.surface ? `${surfaceLabel(d.surface)} bug report` : 'Bug report'}</div>
  <h1>${esc(d.project.name)}</h1>
  <dl class="facts">
    <dt>${d.project.platform === 'android' && d.surface !== 'web' ? 'App' : 'Website'}</dt><dd>${esc(target(d) || '—')}</dd>
    <dt>Version</dt><dd>${esc(version(d))}</dd>
    <dt>Environment</dt><dd>${esc(d.project.env)}</dd>
    <dt>Tested on</dt><dd>${devices.length ? devices.map((e) => esc(e)).join('<br>') : '<span class="muted">Not recorded</span>'}</dd>
    <dt>Report date</dt><dd>${esc(fmtDate(generatedAt))}</dd>
  </dl>
  ${totalsBlock(d.bugs)}
  <h2>Bug summary</h2>
  ${d.bugs.length ? `<table class="summary"><thead><tr><th>Bug ID</th><th>Title</th><th>Priority</th><th>Status</th></tr></thead><tbody>${summaryRows(groups[0]!)}</tbody></table>` : '<p class="muted">No bugs have been reported for this project.</p>'}`;
  } else {
    const cols = priorities(allBugs);
    const projectRows = groups.map((g) => `<tr><td><b>${esc(g.data.project.name)}</b><div class="sub">${esc(target(g.data) || '—')}</div></td>`
      + `<td>${esc(g.data.project.platform === 'android' ? mobileKind(g.data.project) : 'Web')}</td><td>${esc(version(g.data))}</td>`
      + `<td class="num"><b>${g.data.bugs.length}</b></td>${cols.map((p) => `<td class="num">${g.data.bugs.filter((b) => b.priority === p).length}</td>`).join('')}</tr>`).join('');
    const withBugs = groups.filter((g) => g.data.bugs.length);
    cover = `
  <div class="kicker">Bug report</div>
  <h1>All projects</h1>
  <dl class="facts">
    <dt>Projects</dt><dd>${groups.length} (${withBugs.length} with bugs)</dd>
    <dt>Report date</dt><dd>${esc(fmtDate(generatedAt))}</dd>
  </dl>
  ${totalsBlock(allBugs)}
  <h2>Projects</h2>
  <table class="summary projects"><thead><tr><th>Project</th><th>Platform</th><th>Version</th><th class="num">Bugs</th>${cols.map((p) => `<th class="num">${p}</th>`).join('')}</tr></thead><tbody>${projectRows}</tbody></table>
  <h2 class="gap">Bug summary</h2>
  ${withBugs.length ? `<table class="summary"><thead><tr><th>Bug ID</th><th>Title</th><th>Priority</th><th>Status</th></tr></thead><tbody>${withBugs.map((g) =>
    `<tr class="group"><td colspan="4">${esc(g.data.project.name)} · ${g.data.bugs.length} bug${g.data.bugs.length === 1 ? '' : 's'}</td></tr>${summaryRows(g)}`).join('')}</tbody></table>`
    : '<p class="muted">No bugs have been reported in any project.</p>'}`;
  }

  const one = groups[0]!.data;
  const title = many ? 'All projects — Bug report' : `${one.project.name} — ${one.surface ? `${surfaceLabel(one.surface)} bug report` : 'Bug report'}`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: file:; style-src 'unsafe-inline'">
<title>${esc(title)}</title>
<style>
  @page { size: A4; margin: 15mm 14mm 17mm; }
  * { box-sizing: border-box; }
  body { font: 10.5pt/1.45 "Segoe UI", Inter, Arial, sans-serif; color: #1c1f26; margin: 0; }
  h1 { font-size: 20pt; margin: 0 0 1mm; }
  a { color: #2c5bd6; text-decoration: none; }
  .muted { color: #8a8f9c; } .nowrap { white-space: nowrap; }
  .kicker { color: #2c5bd6; font-weight: 600; letter-spacing: .05em; text-transform: uppercase; font-size: 9pt; }
  .facts { display: grid; grid-template-columns: 34mm 1fr; gap: 1mm 4mm; margin: 5mm 0; font-size: 10pt; }
  .facts dt { color: #5b6170; } .facts dd { margin: 0; }
  .totals { display: flex; gap: 3mm; margin: 4mm 0 7mm; }
  .total { flex: 1; border: 1px solid #e3e5ea; border-radius: 2mm; padding: 2.5mm 3mm; }
  .total .n { font-size: 18pt; font-weight: 700; line-height: 1.1; } .total .k { color: #5b6170; font-size: 9pt; }
  h2 { font-size: 12pt; margin: 0 0 2mm; } h2.gap { margin-top: 7mm; }
  .summary { width: 100%; border-collapse: collapse; }
  .summary th { text-align: left; font-size: 8.5pt; color: #5b6170; border-bottom: 1px solid #cfd3db; padding: 1.5mm 2mm 1.5mm 0; }
  .summary td { font-size: 9pt; border-bottom: 1px solid #eef0f3; padding: 1.5mm 2mm 1.5mm 0; vertical-align: top; }
  .summary tr { page-break-inside: avoid; }
  .summary .num { text-align: right; padding-right: 3mm; }
  .summary .sub { color: #8a8f9c; font-size: 8pt; }
  .summary tr.group td { font-weight: 700; font-size: 9.5pt; padding-top: 3.5mm; border-bottom: 1.5px solid #1c1f26; page-break-after: avoid; }
  .bug { page-break-before: always; }
  .sheet { width: 100%; border-collapse: collapse; border: 1px solid #cfd3db; }
  .sheet th, .sheet td { border: 1px solid #cfd3db; padding: 2.5mm 3mm; vertical-align: top; text-align: left; }
  .sheet th { width: 36mm; background: #f3f5f8; font-size: 9.5pt; font-weight: 600; color: #343846; }
  .sheet td { font-size: 10pt; white-space: pre-wrap; }
  .sheet td.ref { font-weight: 700; color: #2c5bd6; }
  .sheet td.title { font-weight: 600; font-size: 11pt; }
  .sheet ol { margin: 0; padding-left: 5.5mm; white-space: normal; } .sheet li { margin: .5mm 0; }
  .pre { white-space: normal; margin-bottom: 1.5mm; color: #343846; }
  .sheet tr { page-break-inside: avoid; break-inside: avoid; }
  .shots { display: flex; gap: 6mm; flex-wrap: wrap; white-space: normal; }
  figure { margin: 0; }
  .shots.places { gap: 4mm; } .shots.places figure { width: calc(33.3% - 3mm); } .shots.places img { max-height: 70mm; }
  figure img { display: block; max-width: 100%; border: 1px solid #d7dbe2; border-radius: 1.5mm; }
  figcaption { font-size: 8pt; color: #5b6170; margin-top: 1mm; }
  .noimg div { border: 1px dashed #cfd3db; padding: 18mm 6mm; color: #8a8f9c; }
  .notes { white-space: normal; font-size: 8.5pt; color: #5b6170; margin-top: 2mm; }
  .sheet td.note { background: #fff8e1; color: #6b5200; }
  .pill { display: inline-block; padding: .3mm 2.5mm; border-radius: 3mm; font-size: 9pt; font-weight: 600; white-space: nowrap; }
  .p-critical { background: #fde2e1; color: #a1161b; }
  .p-high { background: #fde9d7; color: #a4470b; }
  .p-medium { background: #fff4c7; color: #7a5b00; }
  .p-low { background: #e4eefc; color: #1f4f9c; }
  .s-open { background: #fde2e1; color: #a1161b; }
  .s-filed { background: #e4eefc; color: #1f4f9c; }
  .s-closed { background: #e6e8ec; color: #474c59; }
  .retest { font-size: 9pt; color: #5b6170; margin-left: 1.5mm; }
  .retest-note { font-size: 9pt; color: #343846; margin-top: 1mm; }
</style></head>
<body>
<section class="cover">${cover}
</section>
${sheets.join('\n')}
</body></html>`;
}
