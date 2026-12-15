import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, CheckCircle2, FileText, Loader2, MessageCircleQuestion, RefreshCw, RotateCcw, Sparkles, Square } from 'lucide-react';
import { DEFAULT_DEPTH, type Project, type ProjectDoc, type RegenerationView, type TestCase, type TestDepth } from '@mobpilot/shared';
import { post } from '../../lib/api';
import { keys, type GenerationView } from '../../lib/data';
import { cx } from '../../lib/format';
import { invalidate } from '../../lib/query';
import { useApp } from '../../store/app';
import { Badge, Button, Dialog, ErrorNote, Field, Select, Textarea, confirmDialog, toast } from '../../ui';
import { DepthField } from './DepthField';
import { refreshRegeneration as refresh } from './refresh';

/** Step 1: choose what to regenerate and say what changed. */
export function RegenerateDialog({ project, cases, open, onClose }: { project: Project; cases: TestCase[]; open: boolean; onClose: () => void }) {
  const deviceId = useApp((s) => s.deviceId);
  const [module, setModule] = useState('');
  const [instructions, setInstructions] = useState('');
  const [depth, setDepth] = useState<TestDepth>(DEFAULT_DEPTH);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const modules = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of cases) m.set(c.module, (m.get(c.module) ?? 0) + 1);
    return [...m].sort(([a], [b]) => a.localeCompare(b));
  }, [cases]);
  const inScope = module ? cases.filter((c) => c.module === module) : cases;
  const withResult = inScope.filter((c) => c.status === 'passed' || c.status === 'failed').length;

  const start = async (): Promise<void> => {
    setBusy(true); setError(null);
    try {
      await post(`/projects/${project.id}/testcases/regenerate`, {
        module: module || undefined,
        instructions: instructions.trim() || undefined,
        depth,
        deviceId: project.platform === 'android' && deviceId ? deviceId : undefined,
      });
      refresh(project.id);
      toast('success', 'Regeneration started', 'The old test cases were deleted. The agent shows you the new titles in Studio before it writes them.');
      setInstructions(''); onClose();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onClose={onClose} width={720} title="Regenerate test cases"
      description="The current test cases are deleted and the agent writes a new set from your documents, project instructions and the app.">
      <div className="space-y-4">
        <Field label="Which test cases" required>
          <Select value={module} onChange={(e) => setModule(e.target.value)} aria-label="Which test cases">
            <option value="">All modules ({cases.length} cases)</option>
            {modules.map(([m, n]) => <option key={m} value={m}>{m} ({n} case{n === 1 ? '' : 's'})</option>)}
          </Select>
        </Field>
        <DepthField value={depth} onChange={setDepth} />
        <Field label="What changed?" hint="New document version, a redesigned screen, a feature added or removed… The agent uses this to focus.">
          <Textarea rows={3} value={instructions} maxLength={4000} onChange={(e) => setInstructions(e.target.value)}
 placeholder="Login now uses an OTP instead of a password; the Profile screen was redesigned." />
        </Field>
        <div className="rounded-control border border-line bg-surface-1 p-3 text-label text-fg-2">
          <div className="mb-1.5 font-medium text-fg">What happens</div>
          <ul className="list-disc space-y-1 pl-4">
            <li>The {inScope.length} current case{inScope.length === 1 ? '' : 's'}{module ? ` in ${module}` : ''} {inScope.length === 1 ? 'is' : 'are'} <b>deleted</b> as soon as you start
              {withResult > 0 ? `, with their results (${withResult} have a pass/fail result today)` : ''}.</li>
            <li>The agent shows you the new titles in Studio. You untick what you don’t want, and it writes the rest, numbered from 001 again ({module ? `TC_${module}_001` : 'TC_<MODULE>_001'}, …). A bug or script that names an old code will point to the new case with that code.</li>
            <li>Until you finish the review, a copy of the old cases is kept: <b>Restore</b> brings them back and removes the new set.</li>
            <li>The agent may ask you questions in Studio while it works.</li>
          </ul>
        </div>
        <ErrorNote error={error} />
        <div className="flex items-center justify-end gap-2 pt-1">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="danger" icon={<RefreshCw size={14} />} loading={busy} disabled={!inScope.length} onClick={() => void start()}>
            Delete {inScope.length} and regenerate
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

/** Step 2 + 3: progress while the agent works, then the summary with Review / Restore. */
export function RegenerationBanner({ project, view, onReview }: { project: Project; view: RegenerationView; onReview: () => void }) {
  const go = useApp((s) => s.go);
  const [busy, setBusy] = useState(false);
  const { regeneration: r, session, diff } = view;
  // session.live = the agent is working (also after a reply from Studio during the review).
  const working = r.state === 'running' || session.live;
  const waiting = session.status === 'waiting';
  const cleanup = r.kind === 'cleanup';
  const scope = r.module ? `module ${r.module}` : 'all modules';
  const ending = session.status === 'stopped' ? ' (stopped)' : session.status === 'error' ? ' with an error' : '';
  const stop = async (): Promise<void> => {
    setBusy(true);
    await post(`/projects/${project.id}/sessions/${session.id}/stop`).catch((e) => toast.error(e));
    refresh(project.id); setBusy(false);
  };
  const counts = !cleanup ? `${diff.added.length} new written · ${diff.deleted.length} old deleted`
    : diff.deleted.length || !working ? `${diff.deleted.length} of ${r.total} removed${diff.changed?.length ? ` · ${diff.changed.length} updated` : ''}`
      : 'Nothing is removed before you approve it';
  const title = cleanup
    ? waiting ? 'Waiting for your response in Studio: the clean-up is paused until you answer'
      : working ? 'Cleaning up test cases…' : `Clean-up finished${ending}. Keep it, or restore what was removed.`
    : waiting ? `Waiting for your response in Studio: regenerating ${scope} is paused until you answer`
      : working ? `Regenerating ${scope}…` : `Regeneration of ${scope} finished${ending}. Review the new test cases.`;

  return (
    <div role="status" className={cx('flex flex-wrap items-center gap-3 border-b border-line px-6 py-2.5 text-label', waiting ? 'bg-warning/10' : 'bg-accent/5')}>
      {waiting ? <MessageCircleQuestion size={15} className="text-warning" /> : working ? <Loader2 size={15} className="animate-spin text-accent" /> : <CheckCircle2 size={15} className="text-success" />}
      <div className="min-w-0 flex-1">
        <div className="font-medium">{title}</div>
        <div className="text-fg-3">{counts}</div>
      </div>
      <Button size="sm" variant={waiting ? 'primary' : 'ghost'} icon={<ArrowRight size={13} />} onClick={() => go('studio', { sessionId: session.id })}>
        {waiting ? 'Answer in Studio' : 'Open in Studio'}
      </Button>
      {working && <Button size="sm" icon={<Square size={12} />} loading={busy} onClick={() => void stop()}>Stop</Button>}
      {!working && <Button size="sm" variant="primary" onClick={onReview}>Review</Button>}
    </div>
  );
}

/** Step 3: the new set and the deleted old cases, then keep the new set or restore the old one. */
export function RegenerationReview({ project, view, open, onClose }: { project: Project; view: RegenerationView; open: boolean; onClose: () => void }) {
  const { regeneration: r, diff, session } = view;
  const [busy, setBusy] = useState<'keep' | 'restore' | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [showOld, setShowOld] = useState(false);
  const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

  const keep = async (): Promise<void> => {
    const ok = await confirmDialog({
      title: 'Keep the new test cases?',
      body: `The ${plural(diff.deleted.length, 'old case')} cannot be restored after this.`,
      confirmLabel: 'Keep new test cases',
    });
    if (!ok) return;
    setBusy('keep'); setError(null);
    try {
      await post(`/projects/${project.id}/testcases/regeneration/${r.id}/keep`, {});
      refresh(project.id); toast('success', 'New test cases kept'); onClose();
    } catch (e) { setError(e); } finally { setBusy(null); }
  };
  const restore = async (): Promise<void> => {
    const ok = await confirmDialog({
      title: 'Restore the previous test cases?',
      body: `The ${plural(r.total, 'old case')} come back exactly as they were before the regeneration, and the ${plural(diff.added.length, 'new case')} ${diff.added.length === 1 ? 'is' : 'are'} deleted.${session.live ? ' The agent is stopped first.' : ''}`,
      danger: true, confirmLabel: 'Restore',
    });
    if (!ok) return;
    setBusy('restore'); setError(null);
    try {
      await post(`/projects/${project.id}/testcases/regeneration/${r.id}/restore`);
      refresh(project.id); toast('success', 'Previous test cases restored'); onClose();
    } catch (e) { setError(e); } finally { setBusy(null); }
  };

  return (
    <Dialog open={open} onClose={onClose} width={960} title="Review regenerated test cases"
      description={`${plural(diff.added.length, 'new test case')} written · ${diff.deleted.length} old deleted`}>
      <div className="max-h-[62vh] space-y-5 overflow-y-auto pr-1">
        {diff.added.length === 0 && (
          <p className="text-label text-fg-2">The agent did not write any test case. Restore brings the old ones back.</p>
        )}
        {diff.added.length > 0 && (
          <Section title="New test cases" count={diff.added.length}>
            {diff.added.map((c) => (
              <div key={c.id} className="flex items-center gap-2 rounded-control border border-line px-3 py-2">
                <Badge tone="success">New</Badge><span className="font-mono text-caption text-fg-2">{c.code}</span><span className="line-clamp-1">{c.title}</span>
              </div>
            ))}
          </Section>
        )}
        {diff.deleted.length > 0 && (
          <Section title="Old test cases (deleted)" count={diff.deleted.length} hint="Restore brings these back and removes the new set. After Keep they are gone.">
            <Button size="sm" variant="ghost" onClick={() => setShowOld(!showOld)}>{showOld ? 'Hide old cases' : 'Show old cases'}</Button>
            {showOld && diff.deleted.map((c) => (
              <div key={c.id} className="px-1 text-caption text-fg-2"><span className="font-mono">{c.code}</span> {c.title}</div>
            ))}
          </Section>
        )}
      </div>
      <ErrorNote error={error} />
      <div className="flex items-center gap-2 pt-4">
        <Button variant="danger" icon={<RotateCcw size={14} />} loading={busy === 'restore'} disabled={!!busy} onClick={() => void restore()}>Restore previous version</Button>
        <div className="flex-1" />
        <Button variant="ghost" onClick={onClose}>Later</Button>
        <Button variant="primary" loading={busy === 'keep'} disabled={!!busy || session.live || diff.added.length === 0} onClick={() => void keep()}
 title={diff.added.length === 0 ? 'There is no new test case to keep' : undefined}>Keep new test cases</Button>
      </div>
    </Dialog>
  );
}

function Section({ title, count, hint, children }: { title: string; count: number; hint?: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="mb-1 text-label font-semibold">{title} <span className="font-normal text-fg-3">{count}</span></h3>
      {hint && <p className="mb-2 text-caption text-fg-3">{hint}</p>}
      <div className="space-y-2">{children}</div>
    </section>
  );
}

// ─── Generate test cases from the scope documents ──────────────────────────

/** Start: which documents are used, an optional focus, and what the agent will (and won't) do. */
export function GenerateDialog({ project, docs, existing, open, onClose, platform: initial }: {
  project: Project; docs: ProjectDoc[]; existing: number; open: boolean; onClose: () => void;
  /** The tab the user is on: Mobile or Web preselects that side. */
  platform?: 'app' | 'web';
}) {
  const [notes, setNotes] = useState('');
  const [depth, setDepth] = useState<TestDepth>(DEFAULT_DEPTH);
  const [platform, setPlatform] = useState<'all' | 'app' | 'web'>(initial ?? 'all');
  useEffect(() => { if (open) setPlatform(initial ?? 'all'); }, [open, initial]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const start = async (): Promise<void> => {
    setBusy(true); setError(null);
    try {
      await post(`/projects/${project.id}/testcases/generate`, { instructions: notes.trim() || undefined, platform: platform !== 'all' ? platform : undefined, depth });
      invalidate(keys.generation(project.id)); invalidate(keys.sessions(project.id));
      toast('success', 'Generating test cases', 'The agent shows you the titles in Studio first. The test cases appear here as it writes them.');
      setNotes(''); onClose();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onClose={onClose} width={720} title="Generate test cases"
      description="The agent reads your scope documents and writes detailed test cases for every module. No device needed.">
      <div className="space-y-4">
        <div>
          <div className="mb-1.5 text-caption font-medium text-fg-2">From</div>
          <ul className="space-y-1">
            {docs.map((d) => (
              <li key={d.id} className="flex items-center gap-2 text-label"><FileText size={13} className="text-fg-3" />{d.name}
                <Badge className="uppercase">{d.kind}</Badge></li>
            ))}
          </ul>
        </div>
        <Field label="Write cases for" hint="When the documents cover a mobile app and a website, each gets its own modules and shows on the Mobile or Web tab.">
          <Select value={platform} onChange={(e) => setPlatform(e.target.value as 'all' | 'app' | 'web')} aria-label="Write cases for">
            <option value="all">Everything in the documents (mobile and web as separate modules)</option>
            <option value="app">Mobile app only</option>
            <option value="web">Web only (website, portals, admin panel)</option>
          </Select>
        </Field>
        <DepthField value={depth} onChange={setDepth} />
        <Field label="Anything to focus on?" hint="A module to start with, test data to use, rules the documents don't mention…">
          <Textarea rows={3} value={notes} maxLength={4000} onChange={(e) => setNotes(e.target.value)} placeholder="Start with Login and Registration. Test OTP is 123456." />
        </Field>
        <div className="rounded-control border border-line bg-surface-1 p-3 text-label text-fg-2">
          <div className="mb-1.5 font-medium text-fg">What happens</div>
          <ul className="list-disc space-y-1 pl-4">
            <li>The agent splits the scope into modules (features) and shows you the test case titles in Studio. You untick what you don’t want.</li>
            <li>It writes the ones you approve in full. Nothing the documents don’t cover.</li>
            <li>Each case gets its SOW section, phase, role and whether it is confirmed by the SOW, a QA recommendation or needs clarification.</li>
            <li>Cases are saved module by module and appear here as they are saved.</li>
            {existing > 0 && <li>Your {existing} existing case{existing === 1 ? ' is' : 's are'} kept; only missing ones are added.</li>}
            <li>Nothing is tested and no bugs are filed. It asks you only if the documents contradict each other.</li>
          </ul>
        </div>
        <ErrorNote error={error} />
        <div className="flex items-center justify-end gap-2 pt-1">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={<Sparkles size={14} />} loading={busy} onClick={() => void start()}>Generate</Button>
        </div>
      </div>
    </Dialog>
  );
}

/** Progress while the agent writes: how many are saved so far, answer its questions, or stop. */
export function GenerationBanner({ project, view }: { project: Project; view: GenerationView }) {
  const go = useApp((s) => s.go);
  const [busy, setBusy] = useState(false);
  const stop = async (): Promise<void> => {
    setBusy(true);
    await post(`/projects/${project.id}/sessions/${view.session.id}/stop`).catch((e) => toast.error(e));
    invalidate(keys.generation(project.id)); invalidate(keys.sessions(project.id)); setBusy(false);
  };
  const waiting = view.session.status === 'waiting';
  return (
    <div role="status" className={cx('flex flex-wrap items-center gap-3 border-b border-line px-6 py-2.5 text-label', waiting ? 'bg-warning/10' : 'bg-accent/5')}>
      {waiting ? <MessageCircleQuestion size={15} className="text-warning" /> : <Loader2 size={15} className="animate-spin text-accent" />}
      <div className="min-w-0 flex-1">
        <div className="font-medium">{waiting ? 'Waiting for your response in Studio: writing test cases is paused until you answer' : 'Generating test cases from your documents…'}</div>
        <div className="text-fg-3">{view.saved} saved so far</div>
      </div>
      <Button size="sm" variant={waiting ? 'primary' : 'ghost'} icon={<ArrowRight size={13} />} onClick={() => go('studio', { sessionId: view.session.id })}>
        {waiting ? 'Answer in Studio' : 'Open in Studio'}
      </Button>
      <Button size="sm" icon={<Square size={12} />} loading={busy} onClick={() => void stop()}>Stop</Button>
    </div>
  );
}
