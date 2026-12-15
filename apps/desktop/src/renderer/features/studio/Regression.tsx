import { useEffect, useRef } from 'react';
import { BugPlay, FileBarChart, ListRestart } from 'lucide-react';
import { PRIORITIES, bugCaseCodes, canTestOnWeb, type Bug, type PassView, type Priority, type Project, type Script, type TestCase } from '@mobpilot/shared';
import { keys, useActivePass, usePass } from '../../lib/data';
import { invalidate } from '../../lib/query';
import { plural } from '../../lib/format';
import { useApp } from '../../store/app';
import { Button, ProgressBar, Switch } from '../../ui';
import { bugOutcomes } from '../qa/Retest';

/** What the user left out of a regression pass. Nothing left out means everything. */
export interface RegressionChoice { offModules: string[]; offPriorities: Priority[]; retestBugs: boolean; runScripts: boolean }
export const EVERYTHING: RegressionChoice = { offModules: [], offPriorities: [], retestBugs: true, runScripts: true };

export interface RegressionPlan {
  modules: { name: string; cases: number; on: boolean }[];
  priorities: { name: Priority; cases: number; on: boolean }[];
  /** Cases the pass runs (drafts and cases waiting for clarification are left out). */
  cases: number;
  /** Cases in scope it leaves out. */
  notReady: number;
  /** Open bugs and scripts in scope, whether or not their switch is on. */
  openBugs: number;
  scriptsInScope: number;
  error?: string;
  /** The body of POST /regressions (without where it runs and the notes). */
  body: { modules?: string[]; priorities?: Priority[]; retestBugs: boolean; runScripts: boolean };
}

/**
 * What a regression pass with this choice covers, worked out the way the server does it. The server also leaves out
 * what the session cannot reach (app cases without a device), so the report can list a few more cases as left out.
 */
export function regressionPlan(choice: RegressionChoice, cases: TestCase[], bugs: Bug[], scripts: Script[]): RegressionPlan {
  const offM = new Set(choice.offModules);
  const offP = new Set(choice.offPriorities);
  const counts = new Map<string, number>();
  for (const c of cases) counts.set(c.module, (counts.get(c.module) ?? 0) + 1);
  const modules = [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([name, n]) => ({ name, cases: n, on: !offM.has(name) }));
  const inModules = cases.filter((c) => !offM.has(c.module));
  const priorities = PRIORITIES.map((p) => ({ name: p, cases: inModules.filter((c) => c.priority === p).length, on: !offP.has(p) }));
  const inScope = inModules.filter((c) => !offP.has(c.priority));
  const ready = inScope.filter((c) => c.status !== 'draft' && c.basis !== 'clarification');
  const narrowM = modules.some((m) => !m.on);
  const narrowP = priorities.some((p) => !p.on);
  const codes = new Set(inScope.map((c) => c.code));
  const runnable = new Set(ready.map((c) => c.code));
  const openBugs = bugs.filter((b) => b.status !== 'closed'
    && (!narrowM || bugCaseCodes(b).some((code) => codes.has(code)))
    && (!narrowP || !offP.has(b.severity))).length;
  const scriptsInScope = scripts.filter((s) => (!narrowM && !narrowP) || s.covers.some((c) => runnable.has(c))).length;
  const bugsRun = choice.retestBugs ? openBugs : 0;
  const scriptsRun = choice.runScripts ? scriptsInScope : 0;
  const error = modules.length && !modules.some((m) => m.on) ? 'Pick at least one module.'
    : !priorities.some((p) => p.on) ? 'Pick at least one priority.'
      : !ready.length && !bugsRun && !scriptsRun ? 'Nothing to run in this scope: no ready test cases, open bugs or automation scripts.'
        : undefined;
  return {
    modules, priorities, cases: ready.length, notReady: inScope.length - ready.length, openBugs, scriptsInScope, error,
    body: {
      ...(narrowM ? { modules: modules.filter((m) => m.on).map((m) => m.name) } : {}),
      ...(narrowP ? { priorities: priorities.filter((p) => p.on).map((p) => p.name) } : {}),
      retestBugs: choice.retestBugs, runScripts: choice.runScripts,
    },
  };
}

/** The scope picker of the "Regression testing" card: modules, priorities, bugs and scripts, and what that adds up to. */
export function RegressionScope({ project, plan, choice, onChange, showError }: {
  project: Project; plan: RegressionPlan; choice: RegressionChoice; onChange: (c: RegressionChoice) => void; showError: boolean;
}) {
  const toggle = <T,>(list: T[], v: T): T[] => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const on = plan.modules.filter((m) => m.on).length;
  const work = [
    plan.cases ? plural(plan.cases, 'test case') : '',
    choice.retestBugs && plan.openBugs ? plural(plan.openBugs, 'open bug') : '',
    choice.runScripts && plan.scriptsInScope ? plural(plan.scriptsInScope, 'automation script') : '',
  ].filter(Boolean);
  return (
    <div className="mt-5 space-y-4 rounded-tile border border-line bg-surface-1 p-4">
      <div>
        <div className="mb-1.5 flex items-center gap-3 text-caption font-medium text-fg-2">
          <span>Modules <span className="font-normal text-fg-3">{on} of {plan.modules.length}</span></span>
          <div className="flex-1" />
          {plan.modules.length > 1 && <>
            <button type="button" className="text-fg-3 hover:text-fg" onClick={() => onChange({ ...choice, offModules: [] })}>Select all</button>
            <button type="button" className="text-fg-3 hover:text-fg" onClick={() => onChange({ ...choice, offModules: plan.modules.map((m) => m.name) })}>Clear</button>
          </>}
        </div>
        {plan.modules.length ? (
          <div className="grid max-h-52 grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-x-3 gap-y-0.5 overflow-y-auto">
            {plan.modules.map((m) => (
              <label key={m.name} className="flex items-start gap-2 rounded-tag px-1.5 py-1 text-label hover:bg-surface-2">
                <input type="checkbox" className="mt-0.5" checked={m.on} onChange={() => onChange({ ...choice, offModules: toggle(choice.offModules, m.name) })} />
                <span className="min-w-0 flex-1 break-words">{m.name}</span>
                <span className="text-caption text-fg-3 tabular-nums">{m.cases}</span>
              </label>
            ))}
          </div>
        ) : <p className="text-label text-fg-3">No test cases yet: the pass retests the open bugs and runs the scripts.</p>}
      </div>
      {plan.modules.length > 0 && (
        <div>
          <div className="mb-1.5 text-caption font-medium text-fg-2">Priorities</div>
          <div className="flex flex-wrap gap-x-5 gap-y-1">
            {plan.priorities.map((p) => (
              <label key={p.name} className="flex items-center gap-2 text-label">
                <input type="checkbox" checked={p.on} onChange={() => onChange({ ...choice, offPriorities: toggle(choice.offPriorities, p.name) })} />
                {p.name}<span className="text-caption text-fg-3 tabular-nums">{p.cases}</span>
              </label>
            ))}
          </div>
        </div>
      )}
      <div className="space-y-2">
        <label className="flex items-center gap-3 text-label">
          <Switch checked={choice.retestBugs} onChange={(v) => onChange({ ...choice, retestBugs: v })} label="Retest open bugs first" />
          Retest open bugs first <span className="text-fg-3">({plan.openBugs})</span>
        </label>
        <label className="flex items-center gap-3 text-label">
          <Switch checked={choice.runScripts} onChange={(v) => onChange({ ...choice, runScripts: v })} label="Run automation scripts" />
          Run automation scripts <span className="text-fg-3">({plan.scriptsInScope})</span>
        </label>
      </div>
      <div className="space-y-1 border-t border-line pt-3 text-label">
        {showError && plan.error
          ? <p role="alert" className="font-semibold text-danger">{plan.error}</p>
          : <p>{work.length ? `This pass covers ${work.join(', ')}. Bugs come first, then scripts, then the cases, Critical first.` : 'Pick what the pass covers.'}</p>}
        {plan.notReady > 0 && <p className="text-fg-3">{plural(plan.notReady, 'case')} in scope {plan.notReady === 1 ? 'is a draft or waits' : 'are drafts or wait'} for clarification: the report lists {plan.notReady === 1 ? 'it' : 'them'} as left out.</p>}
        {canTestOnWeb(project) && <p className="text-fg-3">On a device the pass runs the app and web cases. Started on web, it runs the web cases only and lists the rest as left out.</p>}
      </div>
    </div>
  );
}

/** Work done in a pass, from 0 to 100: bugs retested, scripts run and cases with a result. */
export function passProgress(v: PassView): number {
  const { bugs, scripts, cases } = v.summary;
  const total = bugs.total + scripts.total + cases.total;
  const done = bugs.total - bugs.notRetested + scripts.run + cases.total - cases.notRun;
  return total ? Math.round((done / total) * 100) : 100;
}

/** One line on a pass's progress: "Bugs: 2 of 4 retested · Scripts: 1 of 3 run · Cases: 40 of 312 run · 3 failed". */
export function passProgressText(v: PassView, done: boolean): string {
  const { bugs, scripts, cases: c } = v.summary;
  if (v.pass.kind === 'retest') return bugOutcomes(bugs, done);
  return [
    bugs.total ? `Bugs: ${bugs.total - bugs.notRetested} of ${bugs.total} retested` : '',
    scripts.total ? `Scripts: ${scripts.run} of ${scripts.total} run` : '',
    c.total ? `Cases: ${c.total - c.notRun} of ${c.total} run` : '',
    c.failed ? `${c.failed} failed` : '',
    c.regressions ? plural(c.regressions, 'regression') : '',
  ].filter(Boolean).join(' · ');
}

/** Above a pass's conversation in Studio: how far the pass is, and its report. */
export function PassStrip({ project, passId, live }: { project: Project; passId: string; live: boolean }) {
  const go = useApp((s) => s.go);
  // While it runs, the light "active pass" view (polled); once it ends, the pass itself, once.
  const active = useActivePass(project.id, live ? 5000 : undefined);
  // Once the session stops, the last polled copy is out of date: never show it as running.
  const own = live && active.data?.pass.id === passId ? active.data : undefined;
  const ended = usePass(project.id, own ? null : passId);
  // The session just ended, and no server event says so: refresh every cached view of the pass (this
  // strip, the Bugs banner, Runs), so none of them keeps showing it as running.
  const wasLive = useRef(live);
  useEffect(() => {
    if (wasLive.current && !live) invalidate(keys.passes(project.id));
    wasLive.current = live;
  }, [live, project.id]);
  const v = own ?? ended.data;
  if (!v) return null;
  const retest = v.pass.kind === 'retest';
  const progress = passProgress(v);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-surface-1 px-4 py-2 text-label">
      {retest ? <BugPlay size={14} className="text-accent" /> : <ListRestart size={14} className="text-accent" />}
      <span className="font-medium">{retest ? 'Bug retest' : 'Regression pass'}</span>
      <ProgressBar value={progress} className="w-24" label={`${progress}% done`} />
      <span className="text-fg-3">{passProgressText(v, !own)}</span>
      <div className="flex-1" />
      <Button size="sm" variant="ghost" icon={<FileBarChart size={13} />} onClick={() => go('runs', { passId })}>{own ? 'View progress' : 'View report'}</Button>
    </div>
  );
}
