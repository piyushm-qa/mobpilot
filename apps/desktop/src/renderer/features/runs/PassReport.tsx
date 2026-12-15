import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, BugPlay, ChevronLeft, ChevronRight, FileDown, ListRestart, Square } from 'lucide-react';
import {
  BLOCKED_REASON_LABEL, BUG_RETEST_LABEL, findBug, mergedBugs, passRetest, passScriptRuns,
  type Bug, type PassView, type Project, type TestPass,
} from '@mobpilot/shared';
import { download, post } from '../../lib/api';
import { keys, useBugs, usePass, usePassCases, usePasses, useRuns, useScripts, type PassCaseRow } from '../../lib/data';
import { cx, plural, timeAgo } from '../../lib/format';
import { invalidate } from '../../lib/query';
import { useApp } from '../../store/app';
import { Badge, Button, EmptyState, ProgressBar, SectionTitle, Select, Skeleton, StatusDot, Tabs, toast, type Tone } from '../../ui';
import { RETEST_TONE } from '../qa/Retest';
import { PRIORITY_TONE } from '../qa/TestCasesView';
import { RunBadge } from '../qa/ScriptsView';
import { passProgress, passProgressText } from '../studio/Regression';

const KIND_LABEL: Record<TestPass['kind'], string> = { retest: 'Bug retest', regression: 'Regression pass' };

/** "Modules AUTH, PAY · Critical, High · web only", or "3 bugs". */
function scopeLine(p: TestPass): string {
  if (p.kind === 'retest') return plural(p.bugIds.length, 'bug');
  return [
    p.scope.onlyBlocked ? 'Blocked test cases only' : '',
    p.scope.modules?.length ? `Modules ${p.scope.modules.join(', ')}` : 'All modules',
    p.scope.priorities?.length ? p.scope.priorities.join(', ') : 'all priorities',
    p.scope.target === 'web' ? 'web only' : '',
  ].filter(Boolean).join(' · ');
}

/** The Runs page's "Retests and regression" tab: every pass, newest first, and the report of the one picked. */
export function PassesTab({ project, passId, onOpenRun }: { project: Project; passId: string | null; onOpenRun: (runId: string) => void }) {
  const [live, setLive] = useState(false);
  const passes = usePasses(project.id, live ? 5000 : undefined);
  const list = useMemo(() => [...(passes.data ?? [])].sort((a, b) => b.pass.createdAt.localeCompare(a.pass.createdAt)), [passes.data]);
  useEffect(() => setLive(list.some((v) => v.session.live)), [list]);
  const [sel, setSel] = useState<string | null>(passId);
  useEffect(() => { if (passId) setSel(passId); }, [passId]);
  const current = list.find((v) => v.pass.id === sel) ?? list[0];

  if (passes.loading && !passes.data) return <div className="space-y-2 p-8">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12" />)}</div>;
  if (!list.length) {
    return <EmptyState icon={<ListRestart size={20} />} title="No retests or regression passes yet"
      body="Retest fixed bugs from the Bugs page, or start Regression testing from Studio → New session. Each pass keeps its own results and report." />;
  }
  return (
    <div className="grid min-h-0 flex-1 grid-cols-[380px_1fr]">
      <div className="min-h-0 overflow-y-auto border-r border-line">
        {list.map((v) => (
          <button key={v.pass.id} type="button" onClick={() => setSel(v.pass.id)}
            className={cx('flex w-full items-start gap-3 border-b border-line px-4 py-3 text-left', current?.pass.id === v.pass.id ? 'bg-surface-2' : 'hover:bg-surface-1')}>
            <span className="mt-0.5 shrink-0 text-fg-2">{v.pass.kind === 'retest' ? <BugPlay size={16} /> : <ListRestart size={16} />}</span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="text-body-s font-medium">{KIND_LABEL[v.pass.kind]}</span>
                {v.session.live && <StatusDot tone="running" pulse />}
                <span className="ml-auto shrink-0 text-caption text-fg-3">{timeAgo(v.pass.createdAt)}</span>
              </div>
              <div className="text-caption break-words text-fg-3">{scopeLine(v.pass)}</div>
              <div className="text-caption text-fg-2">{passProgressText(v, !v.session.live) || 'Nothing recorded yet'}</div>
            </div>
          </button>
        ))}
      </div>
      <div className="min-h-0 overflow-y-auto">
        {current && <PassDetail key={current.pass.id} project={project} passId={current.pass.id} live={current.session.live} onOpenRun={onOpenRun} />}
      </div>
    </div>
  );
}

/** Five or six tiles: in one row from a 1270 px window (140 px tiles left the fifth alone on a second row at
 *  1440), three a row at the 1100 px minimum. Narrow tiles wrap a two-word label; no label is cut. */
const TILE_ROW = 'grid grid-cols-[repeat(auto-fit,minmax(104px,1fr))] gap-3';

function Tile({ label, value, tone }: { label: string; value: number; tone?: 'success' | 'danger' | 'warning' }) {
  const color = !value ? '' : tone === 'success' ? 'text-success' : tone === 'danger' ? 'text-danger' : tone === 'warning' ? 'text-warning' : '';
  return (
    <div className="rounded-card border border-line bg-surface-1 px-4 py-3">
      <div className="text-caption text-fg-3">{label}</div>
      <div className={cx('mt-0.5 text-h4 font-semibold tabular-nums', color)}>{value}</div>
    </div>
  );
}

function PassDetail({ project, passId, live, onOpenRun }: { project: Project; passId: string; live: boolean; onOpenRun: (runId: string) => void }) {
  const go = useApp((s) => s.go);
  const v = usePass(project.id, passId, live ? 5000 : undefined);
  // The list can see the end first and stop this poll: fetch once more, or the last poll's "running" stays.
  const staleLive = !live && !!v.data?.session.live;
  useEffect(() => { if (staleLive) void v.refetch(); }, [staleLive]); // eslint-disable-line react-hooks/exhaustive-deps
  const bugs = useBugs(project.id);
  const runs = useRuns(project.id);
  const scripts = useScripts(project.id);
  const [exporting, setExporting] = useState(false);
  const [stopping, setStopping] = useState(false);
  if (!v.data) return <div className="space-y-3 px-8 py-6">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-16" />)}</div>;
  const view: PassView = v.data;
  const { pass, session, summary } = view;
  const working = session.live;
  const regression = pass.kind === 'regression';
  const c = summary.cases;
  const b = summary.bugs;

  const exportPdf = async (): Promise<void> => {
    setExporting(true);
    try {
      await download(`/projects/${project.id}/passes/${pass.id}/report.pdf`, `${project.name}-${regression ? 'regression' : 'bug-retest'}-report.pdf`);
    } catch (e) { toast.error((e as Error).message); } finally { setExporting(false); }
  };
  const stop = async (): Promise<void> => {
    setStopping(true);
    await post(`/projects/${project.id}/sessions/${session.id}/stop`).catch((e) => toast.error(e));
    invalidate(keys.passes(project.id)); invalidate(keys.sessions(project.id)); setStopping(false);
  };
  const state = working ? (session.status === 'waiting' ? 'Waiting for your answer in Studio' : 'Running')
    : session.status === 'stopped' ? 'Stopped' : session.status === 'error' ? 'Ended with an error' : 'Finished';
  const stateTone: Tone = working ? (session.status === 'waiting' ? 'warning' : 'running') : session.status === 'error' ? 'danger' : session.status === 'stopped' ? 'neutral' : 'success';
  const progress = passProgress(view);

  return (
    <div className="space-y-6 px-8 py-6 animate-fade-in">
      <div className="flex flex-wrap items-start gap-3">
        {/* 16rem before the buttons wrap below: at the 1100 px minimum window a flex-1 column shrank to ~80 px. */}
        <div className="min-w-0 grow basis-64">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-title font-semibold">{KIND_LABEL[pass.kind]}</h2>
            <Badge tone={stateTone} dot>{state}</Badge>
          </div>
          <div className="mt-1 text-label text-fg-3">{new Date(pass.createdAt).toLocaleString()} · {scopeLine(pass)}</div>
          <div className="mt-0.5 font-mono text-caption break-words text-fg-3">{pass.environment}</div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {working && <Button size="sm" icon={<Square size={11} className="fill-current" />} loading={stopping} onClick={() => void stop()}>Stop</Button>}
          <Button size="sm" variant="ghost" icon={<ArrowRight size={13} />} onClick={() => go('studio', { sessionId: session.id })}>Open session</Button>
          <Button size="sm" icon={<FileDown size={13} />} loading={exporting} onClick={() => void exportPdf()}>Export PDF report</Button>
        </div>
      </div>

      {working && (
        <div className="flex items-center gap-3 text-label">
          <ProgressBar value={progress} className="w-48" label={`${progress}% done`} />
          <span className="text-fg-3">{progress}% done · the counts update as the agent records results</span>
        </div>
      )}
      {pass.notes && <p className="rounded-control border border-line bg-surface-1 px-3.5 py-2.5 text-body-s whitespace-pre-wrap"><span className="font-semibold">What changed: </span>{pass.notes}</p>}

      {regression && c.total > 0 && (
        <div className={TILE_ROW}>
          <Tile label="Passed" value={c.passed} tone="success" />
          <Tile label="Failed" value={c.failed} tone="danger" />
          <Tile label="Regressions" value={c.regressions} tone="danger" />
          <Tile label="Blocked" value={c.blocked} tone="warning" />
          <Tile label="Not run" value={c.notRun} tone="warning" />
          {c.excluded > 0 && <Tile label="Left out" value={c.excluded} />}
        </div>
      )}
      {(b.total > 0 || b.reported > 0) && (
        <div className={TILE_ROW}>
          <Tile label="Bugs fixed" value={b.fixed} tone="success" />
          <Tile label="Still failing" value={b.stillFailing} tone="danger" />
          <Tile label="Retest blocked" value={b.blocked} tone="warning" />
          <Tile label="Not retested" value={b.notRetested} tone="warning" />
          <Tile label="New bugs" value={b.reported} tone="danger" />
        </div>
      )}
      {!working && (c.notRun > 0 || b.notRetested > 0) && (
        <p className="rounded-control bg-warning-soft px-3.5 py-2.5 text-label text-fg">
          This pass did not reach everything: {[c.notRun ? plural(c.notRun, 'case') + ' not run' : '', b.notRetested ? plural(b.notRetested, 'bug') + ' not retested' : ''].filter(Boolean).join(' and ')}. They have no result in this pass.
        </p>
      )}

      {summary.modules && summary.modules.length > 0 && (
        <section>
          <SectionTitle>Results by module</SectionTitle>
          <div className="overflow-hidden rounded-card border border-line">
            <table className="w-full text-body-s">
              <thead className="bg-surface-2 text-caption text-fg-3">
                <tr>{['Module', 'Cases', 'Passed', 'Failed', 'Blocked', 'Not run'].map((h, i) => <th key={h} className={cx('px-3.5 py-2 font-semibold', i ? 'text-right' : 'text-left')}>{h}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-line">
                {summary.modules.map((m) => (
                  <tr key={m.module}>
                    <td className="px-3.5 py-2 break-words">{m.module}</td>
                    <td className="px-3.5 py-2 text-right tabular-nums">{m.total}</td>
                    <td className="px-3.5 py-2 text-right tabular-nums text-success">{m.passed || ''}</td>
                    <td className="px-3.5 py-2 text-right tabular-nums text-danger">{m.failed || ''}</td>
                    <td className="px-3.5 py-2 text-right tabular-nums text-warning">{m.blocked || ''}</td>
                    <td className="px-3.5 py-2 text-right tabular-nums text-fg-3">{m.notRun || ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <PassBugs project={project} pass={pass} bugs={bugs.data ?? []} />

      {pass.scriptIds.length > 0 && (
        <section>
          <SectionTitle>Automation scripts</SectionTitle>
          <div className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface-1">
            {pass.scriptIds.map((id) => {
              const run = passScriptRuns(pass, runs.data ?? []).get(id);
              const name = (scripts.data ?? []).find((s) => s.id === id)?.name ?? id;
              return (
                <div key={id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                  <span className="min-w-0 flex-1 text-body-s break-words">{name}</span>
                  {run ? <RunBadge run={run} /> : <Badge>Not run</Badge>}
                  {run && <Button size="sm" variant="ghost" onClick={() => onOpenRun(run.id)}>View run</Button>}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {regression && c.total + c.excluded > 0 && <PassCases project={project} view={view} />}
    </div>
  );
}

/** The pass's bugs with the outcome of their retest in this pass, then the new bugs its session reported. */
function PassBugs({ project, pass, bugs }: { project: Project; pass: TestPass; bugs: Bug[] }) {
  const go = useApp((s) => s.go);
  // Bugs merged into a common bug since this pass are still listed, with the status that bug has now.
  const all = [...bugs, ...mergedBugs(bugs)];
  const byId = new Map(all.map((x) => [x.id, x]));
  const fresh = all.filter((x) => x.sessionId === pass.sessionId && !pass.bugIds.includes(x.id));
  if (!pass.bugIds.length && !fresh.length) return null;
  const row = (bug: Bug | undefined, id: string, outcome: React.ReactNode, note?: string) => (
    <div key={id} className="flex items-start gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          {bug && <Badge tone={PRIORITY_TONE[bug.severity]}>{bug.severity}</Badge>}
          {outcome}
          {bug && <span className="text-caption text-fg-3 capitalize">Now {(findBug(bugs, bug.id) ?? bug).status}</span>}
        </div>
        <div className="mt-1 text-body-s">{bug?.title ?? `${id} (deleted)`}</div>
        {note && <p className="mt-1 text-label whitespace-pre-wrap text-fg-2">{note}</p>}
      </div>
      {bug && <Button size="sm" variant="ghost" onClick={() => go('bugs', { bugId: id })}>Open bug</Button>}
    </div>
  );
  return (
    <section className="space-y-4">
      {pass.bugIds.length > 0 && (
        <div>
          <SectionTitle>Bugs retested</SectionTitle>
          <div className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface-1">
            {pass.bugIds.map((id) => {
              const bug = byId.get(id);
              const r = bug && passRetest(bug, pass);
              return row(bug, id,
                r ? <Badge tone={RETEST_TONE[r.result]} dot>{BUG_RETEST_LABEL[r.result]}{` · checked ${plural(r.attempts, 'time')}`}</Badge> : <Badge>Not retested</Badge>,
                r?.note);
            })}
          </div>
        </div>
      )}
      {fresh.length > 0 && (
        <div>
          <SectionTitle>New bugs found in this pass</SectionTitle>
          <div className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface-1">
            {fresh.map((x) => row(x, x.id, <Badge tone="danger">New</Badge>))}
          </div>
        </div>
      )}
    </section>
  );
}

type CaseFilter = 'all' | 'failed' | 'regressions' | 'blocked' | 'not-run' | 'passed' | 'excluded';
const PAGE = 100;
const RESULT_LABEL = { passed: 'Passed', failed: 'Failed', blocked: 'Blocked' } as const;
const RESULT_TONE: Record<keyof typeof RESULT_LABEL, Tone> = { passed: 'success', failed: 'danger', blocked: 'warning' };

/** Every case of the pass with its result here, by result and module, a page at a time. */
function PassCases({ project, view }: { project: Project; view: PassView }) {
  const { pass, summary } = view;
  const c = summary.cases;
  const [filter, setFilter] = useState<CaseFilter>(c.failed ? 'failed' : 'all');
  const [module, setModule] = useState('');
  const [offset, setOffset] = useState(0);
  useEffect(() => setOffset(0), [filter, module]);
  const query = new URLSearchParams({
    ...(filter !== 'all' ? { result: filter } : {}), ...(module ? { module } : {}), offset: String(offset), limit: String(PAGE),
  }).toString();
  const page = usePassCases(project.id, pass.id, query);
  const total = page.data?.total ?? 0;
  const modules = summary.modules?.map((m) => m.module) ?? [];

  return (
    <section>
      <SectionTitle>Test cases</SectionTitle>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Tabs<CaseFilter> variant="segmented" value={filter} onChange={setFilter} items={[
          { value: 'all', label: 'All', count: c.total + c.excluded },
          { value: 'failed', label: 'Failed', count: c.failed },
          { value: 'regressions', label: 'Regressions', count: c.regressions },
          { value: 'blocked', label: 'Blocked', count: c.blocked },
          { value: 'not-run', label: 'Not run', count: c.notRun },
          { value: 'passed', label: 'Passed', count: c.passed },
          ...(c.excluded ? [{ value: 'excluded' as const, label: 'Left out', count: c.excluded }] : []),
        ]} />
        {modules.length > 1 && (
          <Select compact value={module} onChange={(e) => setModule(e.target.value)} aria-label="Module">
            <option value="">All modules</option>
            {modules.map((m) => <option key={m} value={m}>{m}</option>)}
          </Select>
        )}
      </div>
      {page.loading && !page.data ? <Skeleton className="h-24" /> : total === 0 ? (
        <p className="rounded-card border border-line bg-surface-1 px-4 py-6 text-center text-label text-fg-3">No cases here.</p>
      ) : (
        <>
          <div className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface-1">
            {(page.data?.items ?? []).map((row) => <CaseRow key={row.code} row={row} />)}
          </div>
          {total > PAGE && (
            <div className="mt-3 flex items-center justify-end gap-2 text-label text-fg-3">
              <span>{offset + 1}–{Math.min(offset + PAGE, total)} of {total}</span>
              <Button size="sm" variant="ghost" icon={<ChevronLeft size={13} />} disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>Previous</Button>
              <Button size="sm" variant="ghost" icon={<ChevronRight size={13} />} disabled={offset + PAGE >= total} onClick={() => setOffset(offset + PAGE)}>Next</Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function CaseRow({ row }: { row: PassCaseRow }) {
  const r = row.result;
  const regression = r?.status === 'failed' && row.baseline === 'passed';
  return (
    <div className="flex gap-3 px-4 py-2.5">
      <span className="w-36 shrink-0 font-mono text-caption break-all text-fg-3">{row.code}</span>
      <div className="min-w-0 flex-1">
        <div className="text-body-s">{row.title}</div>
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          <Badge tone={PRIORITY_TONE[row.priority]}>{row.priority}</Badge>
          <span className="text-caption text-fg-3">{row.module}</span>
          {r?.source === 'script' && <span className="text-caption text-fg-3">· by a script</span>}
        </div>
        {row.excluded && <p className="mt-1 text-label text-fg-2">{row.excluded}</p>}
        {r?.status === 'blocked' && r.blockedReason && <p className="mt-1 text-label font-medium text-warning">{BLOCKED_REASON_LABEL[r.blockedReason]}</p>}
        {r?.actual && r.status !== 'passed' && <p className="mt-1 text-label whitespace-pre-wrap text-fg-2">{r.actual}</p>}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        {row.excluded ? <Badge>Left out</Badge> : r ? <Badge tone={RESULT_TONE[r.status]} dot>{RESULT_LABEL[r.status]}</Badge> : <Badge tone="skipped">Not run</Badge>}
        {regression && <span className="text-caption text-danger">Passed before</span>}
      </div>
    </div>
  );
}
