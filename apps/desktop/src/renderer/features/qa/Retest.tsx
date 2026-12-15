import { useEffect, useState } from 'react';
import { ArrowRight, BugPlay, CheckCircle2, FileBarChart, Loader2, MessageCircleQuestion, Square, X } from 'lucide-react';
import {
  APP_SURFACE, BUG_RETEST_LABEL, bugSurface, bugTeamSurfaces, canTestOnWeb, hasAppAndWeb, isCommonBug, orchestratorSettings, placeLabel, surfaceName, teamSurfaces,
  type Bug, type BugRetestResult, type PassBugCounts, type PassView, type Project, type Surface,
} from '@mobpilot/shared';
import { ApiError, post } from '../../lib/api';
import { keys, useActivePass, usePass, useSettings } from '../../lib/data';
import { cx, plural } from '../../lib/format';
import { invalidate } from '../../lib/query';
import { useApp } from '../../store/app';
import { useStudio } from '../studio/state';
import { Badge, Button, Dialog, ErrorNote, Field, IconButton, SectionTitle, Switch, Textarea, toast, type Tone } from '../../ui';
import { EvidenceStrip } from './Evidence';
import { PRIORITY_TONE } from './TestCasesView';
import { WaitingForAnswer } from './WaitingForAnswer';

export const RETEST_TONE: Record<BugRetestResult, Tone> = { fixed: 'success', 'still-failing': 'danger', blocked: 'warning' };
/** Short label for a bug row: the outcome of its latest retest. */
export const RETEST_ROW_LABEL: Record<BugRetestResult, string> = { fixed: 'Retest passed', 'still-failing': 'Retest failed', blocked: 'Retest blocked' };

/** Everything a retest or regression pass changes: passes, bugs, the summary and the session list. */
export const refreshPasses = (pid: string): void => {
  invalidate(keys.passes(pid)); invalidate(keys.bugs(pid)); invalidate(keys.summary(pid)); invalidate(keys.sessions(pid));
};

/**
 * The error of a start that was refused, and when another agent session is in the way (409 with its id),
 * buttons to open that session or stop it. Shared by the retest dialog and the regression start in Studio.
 */
export function StartError({ project, error, onCleared }: { project: Project; error: unknown; onCleared: () => void }) {
  const go = useApp((s) => s.go);
  const [stopping, setStopping] = useState(false);
  if (!error) return null;
  const busy = error instanceof ApiError && error.status === 409 ? error.data['sessionId'] : undefined;
  const busyProject = (error instanceof ApiError && error.data['projectId']) || project.id;
  const stop = async (): Promise<void> => {
    setStopping(true);
    try {
      await post(`/projects/${busyProject}/sessions/${busy}/stop`);
      invalidate(keys.sessions(busyProject)); invalidate(keys.passes(busyProject));
      toast('success', 'Session stopped', 'You can start now.');
      onCleared();
    } catch (e) { toast.error(e, 'Could not stop the session'); } finally { setStopping(false); }
  };
  return (
    <div className="space-y-2">
      <ErrorNote error={error} />
      {busy && (
        <div className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="ghost" icon={<ArrowRight size={13} />} onClick={() => go('studio', { projectId: busyProject, sessionId: busy })}>Open that session</Button>
          <Button size="sm" variant="outline" icon={<Square size={11} className="fill-current" />} loading={stopping} onClick={() => void stop()}>Stop it</Button>
        </div>
      )}
    </div>
  );
}

/**
 * Retest bugs the developers say are fixed. `bugs` is one bug (its "Retest bug" button) or the open bugs of the
 * tab the user is on. App bugs need the selected device; web bugs run in the browser without one.
 */
export function RetestDialog({ project, bugs, open, onClose }: { project: Project; bugs: Bug[]; open: boolean; onClose: () => void }) {
  const go = useApp((s) => s.go);
  const deviceId = useApp((s) => s.deviceId);
  const setSurface = useStudio((s) => s.setSurface);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => { if (open) setError(null); }, [open]);

  const android = project.platform === 'android';
  const reach: Record<Surface, boolean> = { app: android && !!deviceId, web: !android || canTestOnWeb(project) };
  const surfaceOf = (b: Bug): Surface => bugSurface(b, project);
  const ready = bugs.filter((b) => reach[surfaceOf(b)]);
  const left = bugs.filter((b) => !reach[surfaceOf(b)]);
  const needsApp = ready.some((b) => surfaceOf(b) === 'app');
  const split = hasAppAndWeb(project);
  const filed = ready.some((b) => b.external);
  const one = bugs.length === 1;
  // Bugs on two or more surfaces (portals, the phone) can be retested in parallel, one agent per surface.
  const available = new Set(teamSurfaces(project, deviceId).map((x) => x.key));
  const surfaces = [...new Set(ready.flatMap((b) => bugTeamSurfaces(b, project)))].filter((x) => available.has(x));
  const parallelDefault = orchestratorSettings(useSettings().data).parallelByDefault;
  const [parallelChoice, setParallel] = useState<boolean | null>(null);
  const parallel = surfaces.length >= 2 && (parallelChoice ?? parallelDefault);

  const start = async (): Promise<void> => {
    setBusy(true); setError(null);
    try {
      // Only web bugs on an Android project: the browser is enough, the device stays free.
      const where = !android ? {} : needsApp ? { deviceId: deviceId ?? undefined } : { target: 'web' as const };
      const view = await post<PassView>(`/projects/${project.id}/bugs/retest`, {
        bugIds: ready.map((b) => b.id), ...where, notes: notes.trim() || undefined,
        ...(parallel ? { team: { surfaces } } : {}),
      });
      refreshPasses(project.id);
      if (android) setSurface(needsApp ? 'app' : 'web');
      toast('success', ready.length === 1 ? 'Retest started' : `Retesting ${ready.length} bugs`, 'Each bug is updated as soon as the agent records its retest.');
      setNotes(''); onClose();
      go('studio', { sessionId: view.session.id });
    } catch (e) { setError(e); } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onClose={onClose} width={760} title={one ? 'Retest this bug' : 'Retest open bugs'}
      description="The agent follows each bug's steps exactly as reported and checks whether the developers' fix holds.">
      <div className="space-y-4">
        <div>
          <div className="mb-1.5 text-label font-semibold">{ready.length ? `${plural(ready.length, 'bug')} to retest` : 'Nothing to retest in this session'}</div>
          {ready.length > 0 && (
            <ul className="max-h-56 space-y-1.5 overflow-y-auto rounded-control border border-line p-2.5">
              {ready.map((b) => (
                <li key={b.id} className="flex items-start gap-2 text-label">
                  <Badge tone={PRIORITY_TONE[b.severity]} className="shrink-0">{b.severity}</Badge>
                  {split && <Badge className="shrink-0">{surfaceOf(b) === 'web' ? 'Web' : 'App'}</Badge>}
                  <span className="min-w-0 flex-1 pt-0.5">{b.title}</span>
                  {isCommonBug(b) && <span className="shrink-0 pt-0.5 text-fg-3">{plural(b.places!.length, 'place')}</span>}
                </li>
              ))}
            </ul>
          )}
          {left.length > 0 && (
            <p className="mt-2 text-label text-warning">
              {left.every((b) => surfaceOf(b) === 'app')
                ? `${plural(left.length, 'app bug')} ${left.length === 1 ? 'needs' : 'need'} a device and ${left.length === 1 ? 'is' : 'are'} left out. Connect a device to retest ${left.length === 1 ? 'it' : 'them'} too.`
                : `${plural(left.length, 'bug')} cannot be reached in this session (no device or no web URL) and ${left.length === 1 ? 'is' : 'are'} left out.`}
            </p>
          )}
        </div>
        {surfaces.length >= 2 && (
          <div className="flex items-start justify-between gap-4 rounded-control border border-line px-3 py-2.5">
            <div>
              <div className="text-label font-medium">Retest in parallel</div>
              <div className="text-caption text-fg-3">One agent per surface ({surfaces.map((x) => (x === APP_SURFACE ? 'Phone' : surfaceName(project, x))).join(', ')}), each retesting its own bugs at the same time. Uses more tokens.</div>
            </div>
            <Switch label="Retest in parallel" checked={parallel} onChange={setParallel} />
          </div>
        )}
        <Field label="What changed?" hint="The build or release with the fixes, new test data, anything the agent should know.">
          <Textarea rows={2} value={notes} maxLength={4000} onChange={(e) => setNotes(e.target.value)} placeholder="Build 2.3.1 has the fixes. Use the account qa.tester@example.com." />
        </Field>
        <div className="rounded-control border border-line bg-surface-1 p-3 text-label text-fg-2">
          <div className="mb-1.5 font-medium text-fg">What happens</div>
          <ul className="list-disc space-y-1 pl-4">
            <li>The agent looks at the original screenshot, sets up the same data and follows the steps from a clean start. It repeats them: twice for a bug that always happened, three times for one seen once, five times for an intermittent one.</li>
            <li><b>Fixed</b>: the bug is closed, with a screenshot of the expected result.</li>
            {ready.some(isCommonBug) && <li><b>Common bug</b>: every place is checked, and it closes only when all of them are fixed.</li>}
            <li><b>Still failing</b>: the bug stays open, or is reopened, with a new screenshot and what still fails.</li>
            <li><b>Blocked</b>: when the steps cannot be reached (login, test data, device), the bug stays as it is, with the reason.</li>
            <li>A different problem found on the way is reported as a new bug.</li>
            {filed && <li>Jira and ClickUp tickets are not changed: update them yourself.</li>}
            <li>The agent may ask you questions in Studio while it works.</li>
          </ul>
        </div>
        <StartError project={project} error={error} onCleared={() => setError(null)} />
        <div className="flex items-center justify-end gap-2 pt-1">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={<BugPlay size={14} />} loading={busy} disabled={!ready.length} onClick={() => void start()}>
            {ready.length > 1 ? `Retest ${plural(ready.length, 'bug')}` : 'Start retest'}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

/** "2 fixed · 1 still failing · 2 to go" */
export function bugOutcomes(b: PassBugCounts, done: boolean): string {
  return [
    b.fixed ? `${b.fixed} fixed` : '',
    b.stillFailing ? `${b.stillFailing} still failing` : '',
    b.blocked ? `${b.blocked} blocked` : '',
    b.notRetested ? `${b.notRetested} ${done ? 'not retested' : 'to go'}` : '',
    b.reported ? plural(b.reported, 'new bug') : '',
  ].filter(Boolean).join(' · ');
}

/**
 * On the Bugs page: the retest or regression pass the agent is working through (answer its questions, stop it),
 * then, when it ends while the page is open, its outcome with a link to the report.
 */
export function PassBanner({ project }: { project: Project }) {
  const go = useApp((s) => s.go);
  const [live, setLive] = useState(false);
  const active = useActivePass(project.id, live ? 4000 : undefined);
  const current = active.data ?? null;
  useEffect(() => setLive(!!current), [current]);
  // The pass seen running on this page: its outcome stays up when it ends, until dismissed.
  const [seen, setSeen] = useState<PassView | null>(null);
  useEffect(() => { if (current) setSeen(current); }, [current]);
  const ended = usePass(project.id, !current && seen ? seen.pass.id : null);
  const view = current ?? ended.data ?? seen;
  const [stopping, setStopping] = useState(false);
  if (!view) return null;

  const { pass, session, summary } = view;
  const working = !!current && session.live;
  const waiting = working && session.status === 'waiting';
  const retest = pass.kind === 'retest';
  const stop = async (): Promise<void> => {
    setStopping(true);
    await post(`/projects/${project.id}/sessions/${session.id}/stop`).catch((e) => toast.error(e));
    refreshPasses(project.id); setStopping(false);
  };
  const bugs = bugOutcomes(summary.bugs, !working);
  const c = summary.cases;
  const title = working
    ? waiting ? `Waiting for your response in Studio: the ${retest ? 'retest' : 'regression pass'} is paused until you answer`
      : retest ? `Retesting ${plural(summary.bugs.total, 'bug')}…` : 'Regression pass running…'
    : `${retest ? 'Retest' : 'Regression pass'} ${session.status === 'stopped' ? 'stopped' : session.status === 'error' ? 'ended with an error' : 'finished'}`;
  const detail = retest ? bugs
    : [summary.bugs.total ? `Bugs: ${bugs}` : '', c.total ? `Cases: ${c.total - c.notRun} of ${c.total} run${c.failed ? `, ${c.failed} failed` : ''}` : ''].filter(Boolean).join(' · ');

  return (
    <>
      <div role="status" className={cx('flex flex-wrap items-center gap-3 border-b border-line px-6 py-2.5 text-label', waiting ? 'bg-warning/10' : working ? 'bg-accent/5' : 'bg-surface-1')}>
        {waiting ? <MessageCircleQuestion size={15} className="text-warning" /> : working ? <Loader2 size={15} className="animate-spin text-accent" /> : <CheckCircle2 size={15} className="text-success" />}
        <div className="min-w-0 flex-1">
          <div className="font-medium">{title}</div>
          {detail && <div className="text-fg-3">{detail}</div>}
        </div>
        {working && (
          <Button size="sm" variant={waiting ? 'primary' : 'ghost'} icon={<ArrowRight size={13} />} onClick={() => go('studio', { sessionId: session.id })}>
            {waiting ? 'Answer in Studio' : 'Open in Studio'}
          </Button>
        )}
        {working && <Button size="sm" icon={<Square size={11} className="fill-current" />} loading={stopping} onClick={() => void stop()}>Stop</Button>}
        <Button size="sm" variant={working ? 'ghost' : 'primary'} icon={<FileBarChart size={13} />} onClick={() => go('runs', { passId: pass.id })}>
          {working ? 'View progress' : 'View report'}
        </Button>
        {!working && <IconButton label="Dismiss" size="sm" onClick={() => setSeen(null)}><X size={14} /></IconButton>}
      </div>
      {working && <WaitingForAnswer project={project} session={session} work={retest ? 'Retesting bugs' : 'The regression pass'} />}
    </>
  );
}

/** A bug's retests, newest first: outcome, when, how many times it was checked, what the agent saw. */
export function RetestHistory({ project, bug }: { project: Project; bug: Bug }) {
  const go = useApp((s) => s.go);
  const list = [...(bug.retests ?? [])].reverse();
  if (!list.length) return null;
  return (
    <section className="px-8 py-6">
      <SectionTitle>Retest history</SectionTitle>
      <ol className="space-y-3">
        {list.map((r) => (
          <li key={r.id} className="rounded-card border border-line bg-surface-1 p-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={RETEST_TONE[r.result]} dot>{BUG_RETEST_LABEL[r.result]}</Badge>
              {isCommonBug(bug) && <span className="text-label font-medium">{placeLabel(bug.places!.find((x) => x.id === r.placeId) ?? bug.places![0]!, project)}</span>}
              <span className="text-caption text-fg-3">{new Date(r.at).toLocaleString()} · checked {plural(r.attempts, 'time')}</span>
              <div className="flex-1" />
              <Button size="sm" variant="ghost" onClick={() => go('studio', { sessionId: r.sessionId })}>Open session</Button>
              {r.passId && <Button size="sm" variant="ghost" onClick={() => go('runs', { passId: r.passId })}>View report</Button>}
            </div>
            <p className="mt-2 text-body-s whitespace-pre-wrap">{r.note}</p>
            <p className="mt-1.5 font-mono text-caption break-words whitespace-pre-wrap text-fg-3">{r.environment}</p>
            {r.attachments.length > 0 && <div className="mt-2.5"><EvidenceStrip projectId={project.id} ids={r.attachments} /></div>}
          </li>
        ))}
      </ol>
    </section>
  );
}
