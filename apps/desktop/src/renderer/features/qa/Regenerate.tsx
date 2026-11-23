import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, CheckCircle2, FileText, Loader2, RefreshCw, RotateCcw, Sparkles, Square } from 'lucide-react';
import { hasAppAndWeb, type Project, type ProjectDoc, type RegenerationView, type TestCase, type TestCaseContentField } from '@mobpilot/shared';
import { post } from '../../lib/api';
import { keys, type GenerationView } from '../../lib/data';
import { invalidate } from '../../lib/query';
import { useApp } from '../../store/app';
import { Badge, Button, Dialog, ErrorNote, Field, Select, Textarea, confirmDialog, toast } from '../../ui';

const FIELD_LABEL: Record<TestCaseContentField, string> = {
  title: 'Title', module: 'Module', type: 'Type', priority: 'Priority', preconditions: 'Preconditions', testData: 'Test data', steps: 'Steps', expected: 'Expected result',
};

const refresh = (pid: string): void => {
  invalidate(keys.regeneration(pid)); invalidate(keys.testCases(pid)); invalidate(keys.summary(pid)); invalidate(keys.sessions(pid));
};

/** Step 1: choose what to regenerate and say what changed. */
export function RegenerateDialog({ project, cases, open, onClose }: { project: Project; cases: TestCase[]; open: boolean; onClose: () => void }) {
  const deviceId = useApp((s) => s.deviceId);
  const [module, setModule] = useState('');
  const [instructions, setInstructions] = useState('');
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
        deviceId: project.platform === 'android' && deviceId ? deviceId : undefined,
      });
      refresh(project.id);
      toast('success', 'Regeneration started', 'The agent is updating your test cases. You can follow it in Studio.');
      setInstructions(''); onClose();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onClose={onClose} width={600} title="Regenerate test cases"
      description="The agent rewrites the test cases from your documents, project instructions and the app, so they match how the app works now.">
      <div className="space-y-4">
        <Field label="Which test cases" required>
          <Select value={module} onChange={(e) => setModule(e.target.value)} aria-label="Which test cases">
            <option value="">All modules ({cases.length} cases)</option>
            {modules.map(([m, n]) => <option key={m} value={m}>{m} ({n} case{n === 1 ? '' : 's'})</option>)}
          </Select>
        </Field>
        <Field label="What changed?" hint="New document version, a redesigned screen, a feature added or removed… The agent uses this to focus.">
          <Textarea rows={3} value={instructions} maxLength={4000} onChange={(e) => setInstructions(e.target.value)}
            placeholder="Login now uses an OTP instead of a password; the Profile screen was redesigned." />
        </Field>
        <div className="rounded-lg border border-line bg-surface-1 p-3 text-[12.5px] text-fg-2">
          <div className="mb-1.5 font-medium text-fg">What happens</div>
          <ul className="list-disc space-y-1 pl-4">
            <li>A copy of the {inScope.length} current case{inScope.length === 1 ? '' : 's'} is kept, so you can restore it.</li>
            <li>Existing cases keep their codes. Missing cases are added with new codes.</li>
            <li>A case whose steps or expected result change goes back to <b>Pending</b>
              {withResult > 0 ? ` (${withResult} of these have a pass/fail result today)` : ''}: the old result was for the old version.</li>
            <li>Nothing is deleted. Cases that no longer apply are only suggested, and you decide in the review.</li>
            <li>The agent may ask you questions in Studio while it works.</li>
          </ul>
        </div>
        <ErrorNote error={error} />
        <div className="flex items-center justify-end gap-2 pt-1">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={<RefreshCw size={14} />} loading={busy} disabled={!inScope.length} onClick={() => void start()}>Start regeneration</Button>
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
  const scope = r.module ? `module ${r.module}` : 'all modules';
  const stop = async (): Promise<void> => {
    setBusy(true);
    await post(`/projects/${project.id}/sessions/${session.id}/stop`).catch((e) => toast.error(e));
    refresh(project.id); setBusy(false);
  };
  const counts = `${diff.updated.length} updated · ${diff.added.length} added · ${diff.obsolete.length} suggested for removal · ${diff.unchanged} unchanged`;

  return (
    <div role="status" className="flex flex-wrap items-center gap-3 border-b border-line bg-accent/5 px-6 py-2.5 text-[12.5px]">
      {working ? <Loader2 size={15} className="animate-spin text-accent" /> : <CheckCircle2 size={15} className="text-success" />}
      <div className="min-w-0 flex-1">
        <div className="font-medium">
          {working
            ? session.status === 'waiting' ? `Regenerating ${scope}: the agent is waiting for your answer` : `Regenerating ${scope}…`
            : `Regeneration of ${scope} finished${session.status === 'stopped' ? ' (stopped)' : session.status === 'error' ? ' with an error' : ''}. Review the changes.`}
        </div>
        <div className="text-fg-3">{counts}</div>
      </div>
      <Button size="sm" variant="ghost" icon={<ArrowRight size={13} />} onClick={() => go('studio', { sessionId: session.id })}>
        {session.status === 'waiting' ? 'Answer in Studio' : 'Open in Studio'}
      </Button>
      {working && <Button size="sm" icon={<Square size={12} />} loading={busy} onClick={() => void stop()}>Stop</Button>}
      {!working && <Button size="sm" variant="primary" onClick={onReview}>Review changes</Button>}
    </div>
  );
}

/** Step 3: what changed, then keep (optionally removing suggested cases) or restore the copy. */
export function RegenerationReview({ project, view, open, onClose }: { project: Project; view: RegenerationView; open: boolean; onClose: () => void }) {
  const { regeneration: r, diff, session } = view;
  const [remove, setRemove] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<'keep' | 'restore' | null>(null);
  const [error, setError] = useState<unknown>(null);
  const toggle = (code: string): void => setRemove((s) => { const n = new Set(s); if (n.has(code)) n.delete(code); else n.add(code); return n; });

  const keep = async (): Promise<void> => {
    if (remove.size && !(await confirmDialog({ title: `Delete ${remove.size} test case${remove.size > 1 ? 's' : ''}?`, body: [...remove].join(', '), danger: true, confirmLabel: 'Keep changes and delete' }))) return;
    setBusy('keep'); setError(null);
    try {
      await post(`/projects/${project.id}/testcases/regeneration/${r.id}/keep`, { remove: [...remove] });
      refresh(project.id); toast('success', 'Regenerated test cases kept'); onClose();
    } catch (e) { setError(e); } finally { setBusy(null); }
  };
  const restore = async (): Promise<void> => {
    const ok = await confirmDialog({
      title: 'Restore the previous test cases?',
      body: `The ${r.total} case${r.total === 1 ? '' : 's'} go back exactly as they were before the regeneration, and the ${diff.added.length} added case${diff.added.length === 1 ? ' is' : 's are'} deleted.${session.live ? ' The agent is stopped first.' : ''}`,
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
    <Dialog open={open} onClose={onClose} width={820} title="Review regenerated test cases"
      description={`${diff.updated.length} updated · ${diff.added.length} added · ${diff.obsolete.length} suggested for removal · ${diff.unchanged} unchanged`}>
      <div className="max-h-[62vh] space-y-5 overflow-y-auto pr-1">
        {diff.updated.length + diff.added.length + diff.obsolete.length + diff.removed.length === 0 && (
          <p className="text-[12.5px] text-fg-2">The agent did not change any test case.</p>
        )}
        {diff.updated.length > 0 && (
          <Section title="Updated" count={diff.updated.length}>
            {diff.updated.map(({ before, after, fields }) => (
              <div key={after.id} className="rounded-lg border border-line p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[12px] text-fg-2">{after.code}</span>
                  <span className="font-medium">{after.title}</span>
                  {before.status !== after.status && <Badge tone="info" className="ml-auto capitalize">{before.status} → {after.status}</Badge>}
                </div>
                <div className="mt-2 space-y-1.5 text-[12px]">
                  {fields.map((f) => <Change key={f} label={FIELD_LABEL[f]} before={before[f]} after={after[f]} />)}
                </div>
              </div>
            ))}
          </Section>
        )}
        {diff.added.length > 0 && (
          <Section title="Added" count={diff.added.length}>
            {diff.added.map((c) => (
              <div key={c.id} className="flex items-center gap-2 rounded-lg border border-line px-3 py-2">
                <Badge tone="success">New</Badge><span className="font-mono text-[12px] text-fg-2">{c.code}</span><span className="line-clamp-1">{c.title}</span>
              </div>
            ))}
          </Section>
        )}
        {diff.obsolete.length > 0 && (
          <Section title="Suggested for removal" count={diff.obsolete.length} hint="Tick the ones to delete when you keep the changes. Unticked cases stay.">
            {diff.obsolete.map(({ testCase: c, reason }) => (
              <label key={c.id} className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-line px-3 py-2">
                <input type="checkbox" className="mt-0.5" checked={remove.has(c.code)} onChange={() => toggle(c.code)} aria-label={`Delete ${c.code}`} />
                <div className="min-w-0">
                  <div><span className="font-mono text-[12px] text-fg-2">{c.code}</span> <span className="font-medium">{c.title}</span></div>
                  <div className="text-[12px] text-fg-3">{reason}</div>
                </div>
              </label>
            ))}
          </Section>
        )}
        {diff.removed.length > 0 && (
          <Section title="Deleted since the regeneration started" count={diff.removed.length} hint="Restore brings these back.">
            {diff.removed.map((c) => <div key={c.id} className="px-1 text-[12px] text-fg-2"><span className="font-mono">{c.code}</span> {c.title}</div>)}
          </Section>
        )}
      </div>
      <ErrorNote error={error} />
      <div className="flex items-center gap-2 pt-4">
        <Button variant="danger" icon={<RotateCcw size={14} />} loading={busy === 'restore'} disabled={!!busy} onClick={() => void restore()}>Restore previous version</Button>
        <div className="flex-1" />
        <Button variant="ghost" onClick={onClose}>Later</Button>
        <Button variant="primary" loading={busy === 'keep'} disabled={!!busy || session.live} onClick={() => void keep()}>
          {remove.size ? `Keep changes, delete ${remove.size}` : 'Keep changes'}
        </Button>
      </div>
    </Dialog>
  );
}

function Section({ title, count, hint, children }: { title: string; count: number; hint?: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="mb-1 text-[12.5px] font-semibold">{title} <span className="font-normal text-fg-3">{count}</span></h3>
      {hint && <p className="mb-2 text-[12px] text-fg-3">{hint}</p>}
      <div className="space-y-2">{children}</div>
    </section>
  );
}

const show = (v: unknown): string => (Array.isArray(v) ? v.map((s, i) => `${i + 1}. ${String(s)}`).join('\n') : String(v ?? '')) || '—';

function Change({ label, before, after }: { label: string; before: unknown; after: unknown }) {
  return (
    <div className="grid grid-cols-[110px_1fr_1fr] gap-2">
      <span className="text-fg-3">{label}</span>
      <span className="whitespace-pre-wrap text-danger/90 line-through decoration-danger/40">{show(before)}</span>
      <span className="whitespace-pre-wrap text-success">{show(after)}</span>
    </div>
  );
}

// ─── Generate test cases from the scope documents ──────────────────────────

/** Start: which documents are used, an optional focus, and what the agent will (and won't) do. */
export function GenerateDialog({ project, docs, existing, open, onClose, platform: initial }: {
  project: Project; docs: ProjectDoc[]; existing: number; open: boolean; onClose: () => void;
  /** The tab the user is on: App or Web preselects that side. */
  platform?: 'app' | 'web';
}) {
  const [notes, setNotes] = useState('');
  const split = hasAppAndWeb(project);
  const [platform, setPlatform] = useState<'all' | 'app' | 'web'>(initial ?? 'all');
  useEffect(() => { if (open) setPlatform(initial ?? 'all'); }, [open, initial]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const start = async (): Promise<void> => {
    setBusy(true); setError(null);
    try {
      await post(`/projects/${project.id}/testcases/generate`, { instructions: notes.trim() || undefined, platform: split && platform !== 'all' ? platform : undefined });
      invalidate(keys.generation(project.id)); invalidate(keys.sessions(project.id));
      toast('success', 'Generating test cases', 'They appear here module by module as the agent saves them.');
      setNotes(''); onClose();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onClose={onClose} width={600} title="Generate test cases"
      description="The agent reads your scope documents and writes detailed test cases for every module. No device needed.">
      <div className="space-y-4">
        <div>
          <div className="mb-1.5 text-[12px] font-medium text-fg-2">From</div>
          <ul className="space-y-1">
            {docs.map((d) => (
              <li key={d.id} className="flex items-center gap-2 text-[12.5px]"><FileText size={13} className="text-fg-3" />{d.name}
                <Badge className="uppercase">{d.kind}</Badge></li>
            ))}
          </ul>
        </div>
        {split && (
          <Field label="Write cases for">
            <Select value={platform} onChange={(e) => setPlatform(e.target.value as 'all' | 'app' | 'web')} aria-label="Write cases for">
              <option value="all">App and web (separate modules for each)</option>
              <option value="app">App only</option>
              <option value="web">Web only (web version and admin panel)</option>
            </Select>
          </Field>
        )}
        <Field label="Anything to focus on?" hint="A module to start with, test data to use, rules the documents don't mention…">
          <Textarea rows={3} value={notes} maxLength={4000} onChange={(e) => setNotes(e.target.value)} placeholder="Start with Login and Registration. Test OTP is 123456." />
        </Field>
        <div className="rounded-lg border border-line bg-surface-1 p-3 text-[12.5px] text-fg-2">
          <div className="mb-1.5 font-medium text-fg">What happens</div>
          <ul className="list-disc space-y-1 pl-4">
            <li>The agent splits the scope into modules (features) and shows the module map in Studio.</li>
            <li>For each module it writes every kind of case: positive, negative, boundary, edge, UI, spelling and text, usability, security, accessibility and more.</li>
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
    <div role="status" className="flex flex-wrap items-center gap-3 border-b border-line bg-accent/5 px-6 py-2.5 text-[12.5px]">
      <Loader2 size={15} className="animate-spin text-accent" />
      <div className="min-w-0 flex-1">
        <div className="font-medium">{waiting ? 'Generating test cases: the agent is waiting for your answer' : 'Generating test cases from your documents…'}</div>
        <div className="text-fg-3">{view.saved} saved so far</div>
      </div>
      <Button size="sm" variant="ghost" icon={<ArrowRight size={13} />} onClick={() => go('studio', { sessionId: view.session.id })}>
        {waiting ? 'Answer in Studio' : 'Open in Studio'}
      </Button>
      <Button size="sm" icon={<Square size={12} />} loading={busy} onClick={() => void stop()}>Stop</Button>
    </div>
  );
}
