import { useEffect, useState } from 'react';
import { CheckCircle2, ChevronRight, FileBarChart, History, MinusCircle, Trash2, Wand2, Waypoints, XCircle } from 'lucide-react';
import type { Artifact, Project, Run } from '@mobpilot/shared';
import { apiUrl, del, get, post } from '../../lib/api';
import { keys, usePasses, useRuns } from '../../lib/data';
import { invalidate, useQuery } from '../../lib/query';
import { cx, duration, timeAgo } from '../../lib/format';
import { useApp } from '../../store/app';
import { Button, EmptyState, IconButton, PageHeader, SectionTitle, Skeleton, Tabs, confirmDialog, toast } from '../../ui';
import { RunBadge } from '../qa/ScriptsView';
import { ShotLightbox } from '../qa/Evidence';
import { PassesTab } from './PassReport';

export function RunsView({ project }: { project: Project }) {
  const runs = useRuns(project.id);
  const passes = usePasses(project.id);
  const { runId, passId, go } = useApp();
  const list = runs.data ?? [];
  const current = list.find((r) => r.id === runId) ?? list[0];
  // Script runs, or bug retests and regression passes ("View report" opens the second tab on that pass).
  const [tab, setTab] = useState<'runs' | 'passes'>(passId ? 'passes' : 'runs');
  useEffect(() => { if (passId) setTab('passes'); }, [passId]);
  const openRun = (id: string): void => { setTab('runs'); go('runs', { runId: id }); };

  // Keep the list fresh while something is running.
  useEffect(() => {
    if (!list.some((r) => r.status === 'running' || r.status === 'queued')) return;
    const t = setInterval(() => invalidate(keys.runs(project.id)), 3000);
    return () => clearInterval(t);
  }, [list, project.id]);

  const passRate = list.length ? Math.round((list.filter((r) => r.status === 'passed').length / list.length) * 100) : 0;
  return (
    <div className="flex h-full flex-col">
      <PageHeader icon={<History size={17} />} title="Runs" subtitle={tab === 'passes' ? 'Bug retests and regression passes: what each one checked, found and did not reach'
        : list.length ? `${list.length} runs · ${passRate}% passed · flaky runs are flagged automatically` : 'Script execution history'} />
      <div className="border-b border-line px-6">
        <Tabs<'runs' | 'passes'> value={tab} onChange={setTab} items={[
          { value: 'runs', label: 'Script runs', count: list.length },
          { value: 'passes', label: 'Retests and regression', count: passes.data?.length ?? 0 },
        ]} />
      </div>
      {tab === 'passes' ? <PassesTab project={project} passId={passId} onOpenRun={openRun} />
        : runs.loading && !runs.data ? <div className="space-y-2 p-8">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12" />)}</div> : list.length === 0 ? (
        <EmptyState icon={<History size={20} />} title="No runs yet" body="Runs appear here when you, or the agent, execute a script. Each one keeps per-test results, screenshots, logs and Playwright traces." />
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-[380px_1fr]">
          <div className="min-h-0 overflow-y-auto border-r border-line">
            {list.map((r) => {
              const passed = r.tests.filter((t) => t.status === 'passed').length;
              return (
                <button key={r.id} type="button" onClick={() => go('runs', { runId: r.id })}
                  className={cx('flex w-full items-center gap-3 border-b border-line px-4 py-3 text-left', current?.id === r.id ? 'bg-surface-2' : 'hover:bg-surface-1')}>
                  <StatusIcon status={r.status} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2"><span className="truncate text-body-s font-medium">{r.scriptName}</span><span className="font-mono text-caption text-fg-3">v{r.scriptVersion}</span>{r.flaky && <span className="text-caption text-warning">flaky</span>}</div>
                    <div className="text-caption text-fg-3">{r.tests.length ? `${passed}/${r.tests.length} passed · ` : ''}{duration(r.durationMs)} · {timeAgo(r.startedAt)}</div>
                  </div>
                  <ChevronRight size={14} className="text-fg-3" />
                </button>
              );
            })}
          </div>
          <div className="min-h-0 overflow-y-auto">{current && <RunDetail key={current.id} project={project} run={current} />}</div>
        </div>
      )}
    </div>
  );
}

function StatusIcon({ status }: { status: Run['status'] }) {
  if (status === 'passed') return <CheckCircle2 size={17} className="shrink-0 text-success" />;
  if (status === 'failed') return <XCircle size={17} className="shrink-0 text-danger" />;
  if (status === 'running' || status === 'queued') return <span className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-accent border-t-transparent" />;
  if (status === 'error') return <XCircle size={17} className="shrink-0 text-warning" />;
  return <MinusCircle size={17} className="shrink-0 text-fg-3" />;
}

function RunDetail({ project, run }: { project: Project; run: Run }) {
  const go = useApp((s) => s.go);
  const deviceId = useApp((s) => s.deviceId);
  const artifacts = useQuery(`p/${project.id}/artifacts`, () => get<Artifact[]>(`/projects/${project.id}/artifacts`));
  const mine = (artifacts.data ?? []).filter((a) => run.artifacts.includes(a.id));
  const trace = mine.find((a) => a.kind === 'trace');
  const [showLog, setShowLog] = useState(run.status === 'error');
  const [zoom, setZoom] = useState<string | null>(null);

  const openTrace = async () => {
    if (!trace) return;
    try { const { path } = await get<{ path: string }>(`/projects/${project.id}/artifacts/${trace.id}/path`); await window.mobpilot.openTrace(path); }
    catch (e) { toast.error(e, 'Could not open the trace viewer'); }
  };
  const heal = async () => {
    try {
      const s = await post<{ id: string }>(`/projects/${project.id}/sessions`, { mode: 'heal', scriptId: run.scriptId, runId: run.id, deviceId: deviceId ?? undefined, goal: `Fix the failures of ${run.scriptName} v${run.scriptVersion}` });
      invalidate(keys.sessions(project.id));
      go('studio', { sessionId: s.id });
    } catch (e) { toast.error(e); }
  };
  const remove = async () => {
    if (!(await confirmDialog({ title: 'Delete this run?', danger: true, confirmLabel: 'Delete' }))) return;
    await del(`/projects/${project.id}/runs/${run.id}`).catch((e) => toast.error(e));
    invalidate(keys.runs(project.id));
  };

  const passed = run.tests.filter((t) => t.status === 'passed').length;
  const failed = run.tests.filter((t) => t.status === 'failed').length;
  return (
    <div className="space-y-6 px-8 py-6 animate-fade-in">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2"><h2 className="text-title font-semibold">{run.scriptName}</h2><span className="font-mono text-caption text-fg-3">v{run.scriptVersion}</span><RunBadge run={run} /></div>
          <div className="mt-1 text-label text-fg-3">{new Date(run.startedAt).toLocaleString()} · {run.framework === 'appium-wdio' ? `Appium on ${run.deviceId ?? 'device'}` : 'Playwright · Chromium'}</div>
        </div>
        <IconButton label="Delete run" onClick={() => void remove()}><Trash2 size={14} /></IconButton>
      </div>

      <div className="grid grid-cols-4 gap-3">
        {[['Passed', passed, 'text-success'], ['Failed', failed, failed ? 'text-danger' : ''], ['Tests', run.tests.length, ''], ['Duration', duration(run.durationMs), '']].map(([k, v, c]) => (
          <div key={k as string} className="rounded-card border border-line bg-surface-1 px-4 py-3"><div className="text-caption text-fg-3">{k}</div><div className={cx('mt-0.5 text-h4 font-semibold tabular-nums', c as string)}>{v}</div></div>
        ))}
      </div>

      <div className="flex flex-wrap gap-2">
        <Button icon={<FileBarChart size={14} />} onClick={() => void window.mobpilot.openExternal(apiUrl(`/projects/${project.id}/runs/${run.id}/report`))}>HTML report</Button>
        {trace && <Button icon={<Waypoints size={14} />} onClick={() => void openTrace()}>Open trace</Button>}
        {(run.status === 'failed') && <Button variant="primary" icon={<Wand2 size={14} />} onClick={() => void heal()}>Heal with agent</Button>}
        <Button variant="ghost" onClick={() => go('scripts', { scriptId: run.scriptId })}>View script</Button>
      </div>

      {run.status === 'error' && (
        <div className="rounded-tile border border-warning/30 bg-warning-soft/50 p-4 text-label">
          <div className="mb-1 font-semibold text-warning">The run couldn't execute. This is an environment problem, not an app defect</div>
          <div className="text-fg-2">Test cases were not marked failed and no bugs were filed. Check Settings → Environment, then run again.</div>
          {run.error && <pre className="mt-2 max-h-40 overflow-auto font-mono text-caption whitespace-pre-wrap text-fg-2">{run.error}</pre>}
        </div>
      )}

      {run.tests.length > 0 && (
        <section>
          <SectionTitle>Tests</SectionTitle>
          <div className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface-1">
            {run.tests.map((t, i) => (
              <div key={i} className="flex gap-3 px-4 py-3">
                {t.status === 'passed' ? <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-success" /> : t.status === 'failed' ? <XCircle size={16} className="mt-0.5 shrink-0 text-danger" /> : <MinusCircle size={16} className="mt-0.5 shrink-0 text-fg-3" />}
                <div className="min-w-0 flex-1">
                  <div className="text-body-s">{t.title}</div>
                  <div className="text-caption text-fg-3">{duration(t.durationMs)}</div>
                  {t.error && <pre className="mt-2 max-h-44 overflow-auto rounded-tag bg-danger-soft/60 p-2 font-mono text-caption whitespace-pre-wrap text-danger">{t.error}</pre>}
                </div>
                {t.screenshot && (
                  <button type="button" onClick={() => setZoom(t.screenshot!)} className="shrink-0 overflow-hidden rounded-tag border border-line hover:border-accent">
                    <img src={apiUrl(`/projects/${project.id}/artifacts/${t.screenshot}/file`)} alt="" className="h-24 w-auto" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      <section>
        <SectionTitle action={<button type="button" className="text-caption text-fg-3 hover:text-fg" onClick={() => setShowLog(!showLog)}>{showLog ? 'Hide' : 'Show'}</button>}>Console output</SectionTitle>
        {showLog && <pre className="max-h-[420px] overflow-auto rounded-card border border-line bg-surface-1 p-3 font-mono text-caption leading-[1.55] whitespace-pre-wrap text-fg-2">{run.output || '(no output)'}</pre>}
      </section>

      {zoom && <ShotLightbox projectId={project.id} artifactId={zoom} onClose={() => setZoom(null)} />}
    </div>
  );
}
