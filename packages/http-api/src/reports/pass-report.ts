import { appIds, BUG_RETEST_LABEL, findBug, latestPassResults, mergedBugs, passRetest, passScriptRuns, projectUrls, redactSecrets, type Artifact, type Bug, type PassCaseResult, type PassItem, type Project, type Run, type Script, type TestPass } from '@mobpilot/shared';
import type { ServerContext } from '../context';
import { esc, fmtDate, isHighlighted, orderBugs, type ImageSource } from './bug-report';

/**
 * Report of one retest or regression pass: what it set out to check, what it found, and what it never reached.
 * Built only from the pass's records (its snapshot, the results it recorded, the bugs' retests and the script runs
 * its session started); nothing is inferred. A case without a result is "not run", never "passed". All text is
 * HTML-escaped (case and bug text can come from the app under test) and secrets are redacted.
 */
export interface PassReportData {
  project: Project;
  pass: TestPass;
  state: 'running' | 'finished' | 'stopped' | 'error';
  items: PassItem[];
  results: Map<string, PassCaseResult>;
  /** Every bug of the project: the pass's bugs, the new ones and the BUG-NNN numbering of the bug report. */
  bugs: Bug[];
  /** The latest run of each of the pass's scripts. */
  runs: Map<string, Run>;
  scripts: Map<string, Script>;
  artifacts: Map<string, Artifact>;
  generatedAt: Date;
}

export async function collectPassReportData(ctx: ServerContext, pid: string, passId: string, generatedAt = new Date()): Promise<PassReportData> {
  const { store } = ctx;
  const pass = await store.passes.get(pid, passId);
  const [project, items, results, bugs, runs, scripts, artifacts, session] = await Promise.all([
    store.getProject(pid), store.readPassItems(pid, pass.id), store.readPassResults(pid, pass.id), store.bugs.list(pid),
    store.runs.list(pid), store.scripts.list(pid), store.artifacts.list(pid), store.sessions.find(pid, pass.sessionId).catch(() => undefined),
  ]);
  const state = ctx.agents.isWorking(session) ? 'running' : session?.status === 'stopped' ? 'stopped' : session?.status === 'error' ? 'error' : 'finished';
  return {
    project, pass, state, items, results: latestPassResults(results), bugs, runs: passScriptRuns(pass, runs),
    scripts: new Map(scripts.map((s) => [s.id, s])), artifacts: new Map(artifacts.map((a) => [a.id, a])), generatedAt,
  };
}

const r = (s?: string): string => redactSecrets(s ?? '');
const pill = (text: string, tone: 'ok' | 'bad' | 'warn' | 'none'): string => `<span class="pill t-${tone}">${esc(text)}</span>`;
const RESULT_TONE = { fixed: 'ok', 'still-failing': 'bad', blocked: 'warn' } as const;
const CASE_TONE = { passed: 'ok', failed: 'bad', blocked: 'warn' } as const;
const STATE_TEXT: Record<PassReportData['state'], string> = {
  running: 'Still running: the results below are what it found so far',
  finished: 'Finished',
  stopped: 'Stopped before the end',
  error: 'Ended with an error',
};

/** "WFAUTH: TC_WFAUTH_001, TC_WFAUTH_004" lines, one per module. */
function codesByModule(items: PassItem[]): string {
  const by = new Map<string, string[]>();
  for (const i of items) by.set(i.module, [...(by.get(i.module) ?? []), i.code]);
  return [...by].sort(([a], [b]) => a.localeCompare(b))
    .map(([m, codes]) => `<div class="codes"><b>${esc(m)}</b> (${codes.length}): ${codes.map(esc).join(', ')}</div>`).join('');
}

function scopeText(p: TestPass): string {
  const s = p.scope;
  if (p.kind === 'retest') return `${p.bugIds.length} bug${p.bugIds.length === 1 ? '' : 's'} the developers marked as fixed`;
  return [
    s.modules?.length ? `Modules ${s.modules.join(', ')}` : 'Every module',
    s.priorities?.length ? `${s.priorities.join(', ')} priority` : 'every priority',
    s.retestBugs ? 'open bugs retested first' : 'bugs not retested',
    s.runScripts ? 'automation scripts run' : 'scripts not run',
    s.target === 'web' ? 'web only (no device)' : '',
  ].filter(Boolean).join(' · ');
}

export async function renderPassReportHtml(d: PassReportData, imageSrc: ImageSource): Promise<string> {
  const { project, pass } = d;
  const regression = pass.kind === 'regression';
  const refs = new Map(orderBugs(d.bugs).map(({ bug, ref }) => [bug.id, ref]));
  // Bugs merged into a common bug since this pass still count: they are listed under the common bug's id.
  const merged = mergedBugs(d.bugs);
  for (const b of merged) { const into = findBug(d.bugs, b.id); if (into) refs.set(b.id, `${refs.get(into.id) ?? into.id} (merged)`); }
  const all = [...d.bugs, ...merged];
  const byId = new Map(all.map((b) => [b.id, b]));
  const statusNow = (b: Bug): string => (findBug(d.bugs, b.id) ?? b).status;
  const passBugs = pass.bugIds.map((id) => byId.get(id)).filter((b): b is Bug => !!b);
  const newBugs = all.filter((b) => b.sessionId === pass.sessionId && !pass.bugIds.includes(b.id));
  const run = d.items.filter((i) => !i.excluded);
  const left = d.items.filter((i) => i.excluded);
  const res = (i: PassItem): PassCaseResult | undefined => d.results.get(i.code);
  const passed = run.filter((i) => res(i)?.status === 'passed');
  const failed = run.filter((i) => res(i)?.status === 'failed');
  const regressions = failed.filter((i) => i.baseline === 'passed');
  const otherFailed = failed.filter((i) => i.baseline !== 'passed');
  const blocked = run.filter((i) => res(i)?.status === 'blocked');
  const notRun = run.filter((i) => !res(i));
  const retests = passBugs.map((b) => ({ bug: b, retest: passRetest(b, pass) }));
  const count = (k: 'fixed' | 'still-failing' | 'blocked'): number => retests.filter((x) => x.retest?.result === k).length;
  const notRetested = retests.filter((x) => !x.retest).length;
  const target = project.platform === 'android'
    ? [appIds(project).join(', '), pass.scope.target === 'web' || !appIds(project).length ? projectUrls(project).map((u) => u.url).join(', ') : ''].filter(Boolean).join(' · ')
    : project.startUrl ?? '';

  const tile = (n: number, k: string, tone = ''): string => `<div class="total ${tone}"><div class="n">${n}</div><div class="k">${esc(k)}</div></div>`;
  const caseTiles = regression ? `<div class="totals">
    ${tile(run.length, 'Cases in the pass')}${tile(passed.length, 'Passed', 'ok')}${tile(failed.length, 'Failed', failed.length ? 'bad' : '')}
    ${tile(blocked.length, 'Blocked', blocked.length ? 'warn' : '')}${tile(notRun.length, 'Not run', notRun.length ? 'warn' : '')}
    ${regressions.length ? tile(regressions.length, 'Regressions', 'bad') : ''}
  </div>` : '';
  const bugTiles = passBugs.length || newBugs.length ? `<div class="totals">
    ${tile(count('fixed'), 'Bugs fixed and closed', 'ok')}${tile(count('still-failing'), 'Still failing', count('still-failing') ? 'bad' : '')}
    ${tile(count('blocked'), 'Retest blocked', count('blocked') ? 'warn' : '')}${tile(notRetested, 'Not retested', notRetested ? 'warn' : '')}
    ${tile(newBugs.length, 'New bugs', newBugs.length ? 'bad' : '')}
  </div>` : '';
  const unfinished = notRun.length || notRetested
    ? `<p class="callout">${[
      notRun.length ? `${notRun.length} case${notRun.length === 1 ? ' was' : 's were'} not run` : '',
      notRetested ? `${notRetested} bug${notRetested === 1 ? ' was' : 's were'} not retested` : '',
    ].filter(Boolean).join(' and ')}. ${notRun.length === 1 || (!notRun.length && notRetested === 1) ? 'It is' : 'They are'} listed as such below, never as passed or fixed.</p>` : '';

  const sections: string[] = [];

  if (retests.length) {
    sections.push(`<h2>Bugs retested</h2>
<table class="list"><thead><tr><th>Bug ID</th><th>Title</th><th>Severity</th><th>Result</th><th>What the agent saw</th><th>Status now</th></tr></thead><tbody>
${retests.map(({ bug, retest }) => `<tr><td class="nowrap">${esc(refs.get(bug.id) ?? bug.id)}</td><td>${esc(r(bug.title))}</td><td>${esc(bug.severity)}</td>
<td>${retest ? `${pill(BUG_RETEST_LABEL[retest.result], RESULT_TONE[retest.result])}<div class="sub">checked ${retest.attempts} time${retest.attempts === 1 ? '' : 's'}</div>` : pill('Not retested', 'none')}</td>
<td>${retest ? esc(r(retest.note)) : '<span class="muted">The pass ended before this bug</span>'}</td><td>${esc(statusNow(bug))}</td></tr>`).join('')}
</tbody></table>`);
    const figures: string[] = [];
    for (const { bug, retest } of retests) {
      if (!retest) continue;
      const shots = retest.attachments.map((id) => d.artifacts.get(id)).filter((a): a is Artifact => !!a && a.kind === 'screenshot')
        .sort((a, b) => Number(isHighlighted(b)) - Number(isHighlighted(a)));
      const shot = shots[0];
      const src = shot ? await imageSrc(shot) : undefined;
      const caption = `${refs.get(bug.id) ?? bug.id} · ${BUG_RETEST_LABEL[retest.result]} · ${fmtDate(new Date(retest.at))}`;
      figures.push(src
        ? `<figure><img src="${esc(src)}" alt="${esc(caption)}"/><figcaption>${esc(caption)}</figcaption></figure>`
        : `<figure class="noimg"><div>${shot ? 'Image file not found' : 'No screenshot could be taken'}</div><figcaption>${esc(caption)}</figcaption></figure>`);
    }
    if (figures.length) sections.push(`<h2>Retest evidence</h2><p class="muted">The screen when each retest was recorded.</p><div class="shots">${figures.join('')}</div>`);
  }

  if (newBugs.length) {
    sections.push(`<h2>New bugs found in this pass</h2>
<table class="list"><thead><tr><th>Bug ID</th><th>Title</th><th>Severity</th><th>Test case</th><th>Status</th></tr></thead><tbody>
${newBugs.map((b) => `<tr><td class="nowrap">${esc(refs.get(b.id) ?? b.id)}</td><td>${esc(r(b.title))}</td><td>${esc(b.severity)}</td><td class="nowrap">${esc(b.testCaseCode ?? '—')}</td><td>${esc(statusNow(b))}</td></tr>`).join('')}
</tbody></table>`);
  }

  if (pass.scriptIds.length) {
    sections.push(`<h2>Automation scripts</h2>
<table class="list"><thead><tr><th>Script</th><th>Result</th><th>Tests passed</th><th>Run</th></tr></thead><tbody>
${pass.scriptIds.map((id) => {
    const s = d.scripts.get(id);
    const x = d.runs.get(id);
    const tests = x?.tests.length ? `${x.tests.filter((t) => t.status === 'passed').length} of ${x.tests.length}` : '—';
    const result = !x ? pill('Not run', 'none') : x.status === 'passed' ? pill('Passed', 'ok') : x.status === 'failed' ? pill('Failed', 'bad')
      : x.status === 'error' ? pill('Could not run', 'warn') : pill(x.status === 'running' || x.status === 'queued' ? 'Running' : 'Cancelled', 'none');
    return `<tr><td>${esc(s?.name ?? id)}</td><td>${result}</td><td>${tests}</td><td>${x ? esc(fmtDate(new Date(x.startedAt))) : '—'}</td></tr>`;
  }).join('')}
</tbody></table>`);
  }

  if (regression && d.items.length) {
    const modules = [...new Set(run.map((i) => i.module))].sort((a, b) => a.localeCompare(b));
    sections.push(`<h2>Results by module</h2>
<table class="list"><thead><tr><th>Module</th><th class="num">Cases</th><th class="num">Passed</th><th class="num">Failed</th><th class="num">Blocked</th><th class="num">Not run</th></tr></thead><tbody>
${modules.map((m) => {
    const of = run.filter((i) => i.module === m);
    const n = (s?: PassCaseResult['status']): number => of.filter((i) => (s ? res(i)?.status === s : !res(i))).length;
    return `<tr><td>${esc(m)}</td><td class="num">${of.length}</td><td class="num">${n('passed')}</td><td class="num">${n('failed')}</td><td class="num">${n('blocked')}</td><td class="num">${n()}</td></tr>`;
  }).join('')}
</tbody></table>`);
    const caseRows = (list: PassItem[], why: 'seen' | 'reason'): string => `<table class="list"><thead><tr><th>Test case</th><th>Title</th><th>Priority</th><th>${why === 'seen' ? 'What was seen' : 'Reason'}</th>${why === 'seen' ? '<th>Found by</th>' : ''}</tr></thead><tbody>
${list.map((i) => {
    const x = res(i);
    return `<tr><td class="nowrap">${esc(i.code)}</td><td>${esc(r(i.title))}</td><td>${esc(i.priority)}</td><td>${x?.actual ? esc(r(x.actual)) : '<span class="muted">Not recorded</span>'}</td>${why === 'seen' ? `<td>${x?.source === 'script' ? 'Script' : 'Agent'}</td>` : ''}</tr>`;
  }).join('')}
</tbody></table>`;
    if (regressions.length) sections.push(`<h2>Regressions</h2><p class="muted">Passed before this pass, failed in it.</p>${caseRows(regressions, 'seen')}`);
    if (otherFailed.length) sections.push(`<h2>${regressions.length ? 'Other failed cases' : 'Failed cases'}</h2>${caseRows(otherFailed, 'seen')}`);
    if (blocked.length) sections.push(`<h2>Blocked cases</h2>${caseRows(blocked, 'reason')}`);
    if (notRun.length) sections.push(`<h2>Not run</h2><p class="muted">The pass did not reach these cases. They have no result in this pass.</p>${codesByModule(notRun)}`);
    if (left.length) {
      const reasons = [...new Set(left.map((i) => i.excluded!))];
      sections.push(`<h2>Left out</h2><p class="muted">In scope, but this pass could not run them.</p>${reasons.map((why) =>
        `<h3>${esc(why)}</h3>${codesByModule(left.filter((i) => i.excluded === why))}`).join('')}`);
    }
    if (passed.length) sections.push(`<h2>Passed</h2>${codesByModule(passed)}`);
  }

  const kind = regression ? 'Regression report' : 'Bug retest report';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: file:; style-src 'unsafe-inline'">
<title>${esc(`${project.name} — ${kind}`)}</title>
<style>
  @page { size: A4; margin: 15mm 14mm 17mm; }
  * { box-sizing: border-box; }
  body { font: 10.5pt/1.45 "Segoe UI", Inter, Arial, sans-serif; color: #1c1f26; margin: 0; }
  h1 { font-size: 20pt; margin: 0 0 1mm; }
  h2 { font-size: 12.5pt; margin: 8mm 0 2mm; page-break-after: avoid; }
  h3 { font-size: 10.5pt; margin: 4mm 0 1.5mm; page-break-after: avoid; }
  .kind { color: #2c5bd6; font-weight: 600; font-size: 10pt; }
  .muted { color: #8a8f9c; } .nowrap { white-space: nowrap; }
  .facts { display: grid; grid-template-columns: 34mm 1fr; gap: 1mm 4mm; margin: 5mm 0; font-size: 10pt; }
  .facts dt { color: #5b6170; } .facts dd { margin: 0; white-space: pre-wrap; }
  .totals { display: flex; gap: 3mm; margin: 3mm 0 4mm; }
  .total { flex: 1; border: 1px solid #e3e5ea; border-radius: 2mm; padding: 2.5mm 3mm; }
  .total .n { font-size: 17pt; font-weight: 700; line-height: 1.1; } .total .k { color: #5b6170; font-size: 8.5pt; }
  .total.ok .n { color: #1f7a3d; } .total.bad .n { color: #a1161b; } .total.warn .n { color: #8a5a00; }
  .callout { background: #fff8e1; color: #6b5200; border-radius: 1.5mm; padding: 2.5mm 3mm; font-size: 9.5pt; }
  .list { width: 100%; border-collapse: collapse; }
  .list th { text-align: left; font-size: 8.5pt; color: #5b6170; border-bottom: 1px solid #cfd3db; padding: 1.5mm 2mm 1.5mm 0; }
  .list td { font-size: 9pt; border-bottom: 1px solid #eef0f3; padding: 1.5mm 2mm 1.5mm 0; vertical-align: top; white-space: pre-wrap; }
  .list td.nowrap { white-space: nowrap; } /* ".list td" above outranks a bare .nowrap: "BUG-002" split over two lines */
  .list tr { page-break-inside: avoid; }
  .list .num { text-align: right; padding-right: 3mm; }
  .sub { color: #8a8f9c; font-size: 8pt; margin-top: .5mm; }
  .codes { font-size: 8.5pt; margin: 1mm 0; color: #343846; }
  .shots { display: flex; gap: 6mm; flex-wrap: wrap; }
  figure { margin: 0; max-width: calc(50% - 3mm); page-break-inside: avoid; }
  figure img { display: block; max-width: 100%; max-height: 110mm; border: 1px solid #d7dbe2; border-radius: 1.5mm; }
  figcaption { font-size: 8pt; color: #5b6170; margin-top: 1mm; }
  .noimg div { border: 1px dashed #cfd3db; padding: 14mm 6mm; color: #8a8f9c; font-size: 9pt; }
  .pill { display: inline-block; padding: .3mm 2.5mm; border-radius: 3mm; font-size: 8.5pt; font-weight: 600; white-space: nowrap; }
  .t-ok { background: #def5e5; color: #1f7a3d; } .t-bad { background: #fde2e1; color: #a1161b; }
  .t-warn { background: #fff4c7; color: #7a5b00; } .t-none { background: #eef0f3; color: #5b6170; }
</style></head>
<body>
<section class="cover">
  <div class="kind">${esc(kind)}</div>
  <h1>${esc(project.name)}</h1>
  <dl class="facts">
    <dt>${project.platform === 'android' && pass.scope.target !== 'web' ? 'App' : 'Website'}</dt><dd>${esc(target || '—')}</dd>
    <dt>Environment</dt><dd>${esc(project.env)}</dd>
    <dt>Tested on</dt><dd>${esc(r(pass.environment) || '—')}</dd>
    <dt>Scope</dt><dd>${esc(scopeText(pass))}</dd>
    ${pass.notes ? `<dt>What changed</dt><dd>${esc(r(pass.notes))}</dd>` : ''}
    <dt>Started</dt><dd>${esc(fmtDate(new Date(pass.createdAt)))}</dd>
    <dt>Status</dt><dd>${esc(STATE_TEXT[d.state])}</dd>
    <dt>Report date</dt><dd>${esc(fmtDate(d.generatedAt))}</dd>
  </dl>
  ${caseTiles}${bugTiles}${unfinished}
</section>
${sections.join('\n')}
</body></html>`;
}
