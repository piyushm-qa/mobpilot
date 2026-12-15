import { useEffect, useState } from 'react';
import { CircleSlash, ListRestart } from 'lucide-react';
import { BLOCKED_REASON_LABEL, blockedCounts, canTestOnWeb, casePlatform, modulePlatforms, type PassView, type Project, type TestCase } from '@mobpilot/shared';
import { post } from '../../lib/api';
import { plural } from '../../lib/format';
import { useApp } from '../../store/app';
import { useStudio } from '../studio/state';
import { Button, Dialog, Field, Textarea, toast } from '../../ui';
import { StartError, refreshPasses } from './Retest';

/** "Sign-in needed 8 · Test data needed 4 · No reason given 2" */
const reasonLine = (cases: TestCase[]): string => blockedCounts(cases)
  .map(({ reason, count }) => `${reason ? BLOCKED_REASON_LABEL[reason] : 'No reason given'} ${count}`).join(' · ');

/** On the Test cases page: how many of the project's cases are blocked and why, and the way to run them again. */
export function BlockedStrip({ project, cases, disabled }: { project: Project; cases: TestCase[]; disabled?: string }) {
  const [open, setOpen] = useState(false);
  const blocked = cases.filter((c) => c.status === 'blocked');
  if (!blocked.length) return null;
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-warning/5 px-6 py-1.5 text-caption text-fg-2">
        <CircleSlash size={14} className="shrink-0 text-warning" />
        <span className="font-medium text-fg">{plural(blocked.length, 'test case')} blocked</span>
        <span className="min-w-0 flex-1">{reasonLine(blocked)}</span>
        <Button size="sm" variant="ghost" icon={<ListRestart size={13} />} disabled={!!disabled} title={disabled} onClick={() => setOpen(true)}>Run blocked again</Button>
      </div>
      <RunBlockedDialog project={project} cases={cases} blocked={blocked} open={open} onClose={() => setOpen(false)} />
    </>
  );
}

function RunBlockedDialog({ project, cases, blocked, open, onClose }: { project: Project; cases: TestCase[]; blocked: TestCase[]; open: boolean; onClose: () => void }) {
  const go = useApp((s) => s.go);
  const deviceId = useApp((s) => s.deviceId);
  const setSurface = useStudio((s) => s.setSurface);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => { if (open) setError(null); }, [open]);

  const android = project.platform === 'android';
  const reach = { app: android && !!deviceId, web: !android || canTestOnWeb(project) };
  const platforms = modulePlatforms(project, cases);
  const needs = (c: TestCase, side: 'app' | 'web'): boolean => { const p = casePlatform(c, platforms); return p === side || p === 'both'; };
  // What this session cannot run, as the server leaves it out too.
  const unclear = blocked.filter((c) => c.basis === 'clarification');
  const clear = blocked.filter((c) => c.basis !== 'clarification');
  const noPhone = clear.filter((c) => needs(c, 'app') && !reach.app);
  const noWeb = clear.filter((c) => needs(c, 'web') && !reach.web);
  const runnable = clear.filter((c) => !noPhone.includes(c) && !noWeb.includes(c));
  const left = [
    { cases: noPhone, why: 'a phone', fix: 'Connect one, or start an emulator.' },
    { cases: noWeb, why: 'the web', fix: 'Add a web URL to the project.' },
    { cases: unclear, why: 'an answer from the PM or BA', fix: '' },
  ].filter((x) => x.cases.length);
  const start = async (): Promise<void> => {
    setBusy(true); setError(null);
    try {
      const onPhone = runnable.some((c) => needs(c, 'app'));
      const where = !android ? {} : onPhone && deviceId ? { deviceId } : { target: 'web' as const };
      const view = await post<PassView>(`/projects/${project.id}/regressions`, { onlyBlocked: true, ...where, notes: notes.trim() || undefined });
      refreshPasses(project.id);
      if (android) setSurface(onPhone ? 'app' : 'web');
      toast('success', 'Running the blocked test cases again', 'Each one is updated as soon as the agent records its result.');
      setNotes(''); onClose();
      go('studio', { sessionId: view.session.id });
    } catch (e) { setError(e); } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onClose={onClose} width={680} title="Run blocked test cases again"
      description={`The agent tries ${blocked.length === 1 ? 'the blocked test case' : `${blocked.length} blocked test cases`} again and updates the results.`}>
      <div className="space-y-4">
        <div>
          <div className="mb-1.5 text-label font-semibold">Why they are blocked</div>
          <ul className="space-y-1 text-label text-fg-2">
            {blockedCounts(blocked).map(({ reason, count }) => (
              <li key={reason ?? 'none'} className="flex items-center justify-between gap-3 rounded-control border border-line px-3 py-1.5">
                <span>{reason ? BLOCKED_REASON_LABEL[reason] : 'No reason given'}</span><span className="text-fg-3">{count}</span>
              </li>
            ))}
          </ul>
        </div>
        <Field label="What the agent needs" hint="An account to sign in with, test data, the answer to its question or the new build. The agent asks in Studio for anything still missing.">
          <Textarea rows={3} value={notes} maxLength={4000} onChange={(e) => setNotes(e.target.value)} placeholder="Admin account: qa.admin@example.com. Test OTP is 123456." />
        </Field>
        {left.map((x) => (
          <p key={x.why} className="text-label text-warning">{plural(x.cases.length, 'test case')} left out: {x.cases.length === 1 ? 'it needs' : 'they need'} {x.why}. {x.fix}</p>
        ))}
        <StartError project={project} error={error} onCleared={() => setError(null)} />
        <div className="flex items-center justify-end gap-2 pt-1">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={<ListRestart size={14} />} loading={busy} disabled={!runnable.length} onClick={() => void start()}>Run {plural(runnable.length, 'test case')}</Button>
        </div>
      </div>
    </Dialog>
  );
}
