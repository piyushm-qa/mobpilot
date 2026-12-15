import { useState } from 'react';
import { ListX, RotateCcw } from 'lucide-react';
import { DEFAULT_DEPTH, type Project, type RegenerationView, type TestCase, type TestDepth } from '@mobpilot/shared';
import { post } from '../../lib/api';
import { plural } from '../../lib/format';
import { Button, Dialog, ErrorNote, Field, Textarea, confirmDialog, toast } from '../../ui';
import { DepthField } from './DepthField';
import { refreshRegeneration as refresh } from './refresh';

/** Start: the agent looks for test cases to merge or remove, and the user decides on its list in Studio. */
export function CleanUpDialog({ project, cases, open, onClose }: { project: Project; cases: TestCase[]; open: boolean; onClose: () => void }) {
  const [depth, setDepth] = useState<TestDepth>(DEFAULT_DEPTH);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const start = async (): Promise<void> => {
    setBusy(true); setError(null);
    try {
      await post(`/projects/${project.id}/testcases/cleanup`, { depth, instructions: notes.trim() || undefined });
      refresh(project.id);
      toast('success', 'Clean-up started', 'The agent shows you what it would remove. Nothing goes before you approve it.');
      setNotes(''); onClose();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onClose={onClose} width={720} title="Clean up test cases"
      description={`The agent reads the ${plural(cases.length, 'test case')} of this project and suggests which to merge or remove.`}>
      <div className="space-y-4">
        <DepthField label="How many test cases to keep" value={depth} onChange={setDepth} />
        <Field label="Anything to keep or drop?" hint="A module to leave alone, a feature that is gone, the kind of test case you don’t need.">
          <Textarea rows={2} value={notes} maxLength={4000} onChange={(e) => setNotes(e.target.value)} placeholder="Keep every payment case. The Offers screen no longer exists." />
        </Field>
        <div className="rounded-control border border-line bg-surface-1 p-3 text-label text-fg-2">
          <div className="mb-1.5 font-medium text-fg">What happens</div>
          <ul className="list-disc space-y-1 pl-4">
            <li>The agent lists the test cases that repeat each other, don’t belong to this product or can’t be run here, with a reason for each.</li>
            <li>You tick the ones to remove. <b>Nothing is removed before that.</b></li>
            <li>Test cases that an open bug or an automation script uses always stay.</li>
            <li>When it is done you can <b>Restore</b> everything, until you keep the clean-up.</li>
          </ul>
        </div>
        <ErrorNote error={error} />
        <div className="flex items-center justify-end gap-2 pt-1">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={<ListX size={14} />} loading={busy} disabled={!cases.length} onClick={() => void start()}>Start clean-up</Button>
        </div>
      </div>
    </Dialog>
  );
}

/** When it is done: what was removed and merged, then keep it or put everything back. */
export function CleanUpReview({ project, view, blocked, open, onClose }: {
  project: Project; view: RegenerationView; open: boolean; onClose: () => void;
  /** Test cases still blocked: the next thing to look at. */
  blocked: number;
}) {
  const { regeneration: r, session, diff } = view;
  const changed = diff.changed ?? [];
  const [busy, setBusy] = useState<'keep' | 'restore' | null>(null);
  const [error, setError] = useState<unknown>(null);

  const keep = async (): Promise<void> => {
    if (!(await confirmDialog({ title: 'Keep the clean-up?', body: `The ${plural(diff.deleted.length, 'removed test case')} cannot be restored after this.`, confirmLabel: 'Keep the clean-up' }))) return;
    setBusy('keep'); setError(null);
    try {
      await post(`/projects/${project.id}/testcases/regeneration/${r.id}/keep`, {});
      refresh(project.id);
      toast('success', 'Clean-up kept', blocked ? `${plural(blocked, 'test case')} still blocked. Use “Run blocked again” to try ${blocked === 1 ? 'it' : 'them'} once more.` : undefined);
      onClose();
    } catch (e) { setError(e); } finally { setBusy(null); }
  };
  const restore = async (): Promise<void> => {
    if (!(await confirmDialog({
      title: 'Restore the removed test cases?',
      body: `The ${plural(diff.deleted.length, 'removed test case')} come back${changed.length ? ', and the ones they were merged into read as before' : ''}. Results recorded since then stay.${session.live ? ' The agent is stopped first.' : ''}`,
      confirmLabel: 'Restore',
    }))) return;
    setBusy('restore'); setError(null);
    try {
      await post(`/projects/${project.id}/testcases/regeneration/${r.id}/restore`);
      refresh(project.id); toast('success', 'Test cases restored'); onClose();
    } catch (e) { setError(e); } finally { setBusy(null); }
  };

  return (
    <Dialog open={open} onClose={onClose} width={860} title="Review the clean-up"
      description={`${plural(diff.deleted.length, 'test case')} removed${changed.length ? `, ${changed.length} updated` : ''}. ${plural(r.total - diff.deleted.length, 'test case')} left.`}>
      <div className="max-h-[60vh] space-y-5 overflow-y-auto pr-1">
        <CaseList title="Removed" cases={diff.deleted} empty="No test case was removed." />
        {changed.length > 0 && <CaseList title="Updated with what was merged into them" cases={changed} />}
      </div>
      <ErrorNote error={error} className="mt-3" />
      <div className="flex items-center gap-2 pt-4">
        <Button icon={<RotateCcw size={14} />} loading={busy === 'restore'} disabled={!!busy} onClick={() => void restore()}>Restore</Button>
        <div className="flex-1" />
        <Button variant="ghost" onClick={onClose}>Later</Button>
        <Button variant="primary" loading={busy === 'keep'} disabled={!!busy || session.live} onClick={() => void keep()}>Keep the clean-up</Button>
      </div>
    </Dialog>
  );
}

function CaseList({ title, cases, empty }: { title: string; cases: TestCase[]; empty?: string }) {
  return (
    <section>
      <h3 className="mb-1.5 text-label font-semibold">{title} <span className="font-normal text-fg-3">{cases.length}</span></h3>
      {!cases.length && empty && <p className="text-label text-fg-2">{empty}</p>}
      <ul className="space-y-1">
        {cases.map((c) => (
          <li key={c.id} className="flex items-start gap-2 text-label"><span className="shrink-0 pt-0.5 font-mono text-caption text-fg-2">{c.code}</span><span className="min-w-0 break-words">{c.title}</span></li>
        ))}
      </ul>
    </section>
  );
}
