import { useEffect, useMemo, useState } from 'react';
import { Bug as BugIcon, CheckCircle2, ExternalLink, FileDown, Globe, Pencil, Plus, RotateCcw, Send, Smartphone, Trash2, X } from 'lucide-react';
import { LIMITS, bugSurface, hasAppAndWeb, type Bug, type BugStatus, type Priority, type Project, type Surface } from '@mobpilot/shared';
import { apiUrl, del, download, post, put } from '../../lib/api';
import { keys, useBugs, useSettings } from '../../lib/data';
import { invalidate } from '../../lib/query';
import { cx, timeAgo } from '../../lib/format';
import { first, rules, useValidation } from '../../lib/validate';
import { Badge, Button, Dialog, EmptyState, ErrorNote, Field, IconButton, Input, PageHeader, SectionTitle, Select, Skeleton, Tabs, Textarea, confirmDialog, toast, type Tone } from '../../ui';
import { PRIORITY_TONE } from './TestCasesView';
import { EvidenceStrip } from './Evidence';

const STATUS_TONE: Record<BugStatus, Tone> = { open: 'danger', filed: 'info', closed: 'neutral' };
const PRIORITIES: Priority[] = ['Critical', 'High', 'Medium', 'Low'];

export function BugsView({ project }: { project: Project }) {
  const bugs = useBugs(project.id);
  const [filter, setFilter] = useState<BugStatus | 'all'>('all');
  const [sel, setSel] = useState<string | null>(null);
  const [editing, setEditing] = useState<Bug | 'new' | null>(null);
  const everything = bugs.data ?? [];
  // Android projects with a web side split their bugs into App and Web.
  const split = hasAppAndWeb(project);
  const [tab, setTab] = useState<'all' | Surface>('all');
  const onTab = (b: Bug, t: 'all' | Surface): boolean => !split || t === 'all' || bugSurface(b, project) === t;
  const all = useMemo(() => everything.filter((b) => onTab(b, tab)), [everything, tab, split, project.platform]); // eslint-disable-line react-hooks/exhaustive-deps -- onTab only reads these
  const list = useMemo(() => all.filter((b) => filter === 'all' || b.status === filter), [all, filter]);
  const current = all.find((b) => b.id === sel) ?? list[0];

  useEffect(() => { if (sel && !all.some((b) => b.id === sel)) setSel(null); }, [all, sel]);
  const tabCount = (t: Surface): number => everything.filter((b) => bugSurface(b, project) === t).length;

  const [exporting, setExporting] = useState<'project' | 'all' | null>(null);
  const exportPdf = async (scope: 'project' | 'all'): Promise<void> => {
    setExporting(scope);
    try {
      if (scope === 'all') await download('/reports/bugs.pdf', 'All-projects-bug-report.pdf');
      // On the App or Web tab, only that side's bugs go into the report.
      else if (split && tab !== 'all') await download(`/projects/${project.id}/reports/bugs.pdf?surface=${tab}`, `${project.name}-${tab === 'web' ? 'Web' : 'App'}-bug-report.pdf`);
      else await download(`/projects/${project.id}/reports/bugs.pdf`, `${project.name}-bug-report.pdf`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setExporting(null);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <PageHeader icon={<BugIcon size={17} />} title="Bugs" subtitle="Product defects only. Environment and tooling failures are kept out of this list."
        actions={<>
          <Button icon={<FileDown size={14} />} loading={exporting === 'project'} disabled={all.length === 0 || exporting !== null} onClick={() => void exportPdf('project')}
            title={split && tab !== 'all' ? `Only the ${tab} bugs (${all.length})` : undefined}>{split && tab !== 'all' ? `Export ${tab === 'web' ? 'Web' : 'App'} PDF report` : 'Export PDF report'}</Button>
          <Button icon={<FileDown size={14} />} loading={exporting === 'all'} disabled={exporting !== null} onClick={() => void exportPdf('all')}
            title="One PDF with the bugs of every project, grouped by project">Export all projects (PDF)</Button>
          <Button variant="primary" icon={<Plus size={14} />} onClick={() => setEditing('new')}>Report bug</Button>
        </>} />
      {bugs.loading && !bugs.data ? <div className="space-y-2 p-6">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-14" />)}</div>
        : everything.length === 0 ? (
          <EmptyState icon={<BugIcon size={20} />} title="No bugs reported" body="When the agent finds a real product defect it files a reproducible report here, with screenshots and the environment."
            action={<Button icon={<Plus size={14} />} onClick={() => setEditing('new')}>Report one manually</Button>} />
        ) : (
          <div className="grid min-h-0 flex-1 grid-cols-[360px_1fr]">
            <div className="flex min-h-0 flex-col border-r border-line">
              {split && (
                <div className="border-b border-line px-3 py-2">
                  <Tabs<'all' | Surface> value={tab} onChange={(t) => { setTab(t); setSel(null); }} items={[
                    { value: 'all', label: 'All', count: everything.length },
                    { value: 'app', label: 'App', icon: <Smartphone size={13} />, count: tabCount('app') },
                    { value: 'web', label: 'Web', icon: <Globe size={13} />, count: tabCount('web') },
                  ]} />
                </div>
              )}
              <div className="flex gap-1 border-b border-line px-3 py-2">
                {(['all', 'open', 'filed', 'closed'] as const).map((f) => (
                  <button key={f} type="button" onClick={() => setFilter(f)} className={cx('rounded-md px-2 py-1 text-[12px] capitalize', filter === f ? 'bg-surface-3 text-fg' : 'text-fg-3 hover:text-fg-2')}>
                    {f} <span className="text-fg-3">{f === 'all' ? all.length : all.filter((b) => b.status === f).length}</span>
                  </button>
                ))}
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto">
                {list.length === 0 && <p className="px-4 py-6 text-center text-[12.5px] text-fg-3">{all.length === 0 ? `No ${tab === 'web' ? 'web' : 'app'} bugs reported.` : `No ${filter} bugs here.`}</p>}
                {list.map((b) => (
                  <button key={b.id} type="button" onClick={() => setSel(b.id)}
                    className={cx('block w-full border-b border-line px-4 py-3 text-left', current?.id === b.id ? 'bg-surface-2' : 'hover:bg-surface-1')}>
                    <div className="line-clamp-2 text-[13px] font-medium">{b.title}</div>
                    <div className="mt-1.5 flex items-center gap-1.5">
                      <Badge tone={PRIORITY_TONE[b.severity]}>{b.severity}</Badge>
                      <Badge tone={STATUS_TONE[b.status]} className="capitalize">{b.status}</Badge>
                      {split && tab === 'all' && <Badge>{bugSurface(b, project) === 'web' ? 'Web' : 'App'}</Badge>}
                      {b.testCaseCode && <span className="font-mono text-[11.5px] text-fg-3">{b.testCaseCode}</span>}
                      <span className="ml-auto text-[11.5px] text-fg-3">{timeAgo(b.createdAt)}</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
            <div className="min-h-0 overflow-y-auto">{current && list.length > 0 && <BugDetail key={current.id} project={project} bug={current} onEdit={() => setEditing(current)} />}</div>
          </div>
        )}
      <Dialog open={!!editing} onClose={() => setEditing(null)} width={680} title={editing === 'new' ? 'Report a bug' : 'Edit bug'}>
        {editing && <BugForm project={project} bug={editing === 'new' ? undefined : editing} surface={tab === 'all' ? undefined : tab} onDone={(id) => { setEditing(null); if (id) setSel(id); }} />}
      </Dialog>
    </div>
  );
}

function BugDetail({ project, bug, onEdit }: { project: Project; bug: Bug; onEdit: () => void }) {
  const settings = useSettings().data;
  const [filing, setFiling] = useState<string | null>(null);
  const refresh = () => { invalidate(keys.bugs(project.id)); invalidate(keys.summary(project.id)); };

  const file = async (system: 'clickup' | 'jira') => {
    setFiling(system);
    try {
      const b = await post<Bug>(`/projects/${project.id}/bugs/${bug.id}/file`, { system });
      toast('success', `Filed in ${system === 'jira' ? 'Jira' : 'ClickUp'}`, b.external?.url);
      refresh();
    } catch (e) { toast.error(e, 'Filing failed'); } finally { setFiling(null); }
  };
  const setStatus = async (status: BugStatus) => { await put(`/projects/${project.id}/bugs/${bug.id}`, { status }).catch((e) => toast.error(e)); refresh(); };
  const remove = async () => {
    if (!(await confirmDialog({ title: 'Delete this bug?', danger: true, confirmLabel: 'Delete' }))) return;
    await del(`/projects/${project.id}/bugs/${bug.id}`).catch((e) => toast.error(e));
    refresh();
  };

  const meta: [string, React.ReactNode][] = [
    ['Severity', <Badge key="s" tone={PRIORITY_TONE[bug.severity]}>{bug.severity}</Badge>],
    ['Priority', <Badge key="p" tone={PRIORITY_TONE[bug.priority ?? bug.severity]}>{bug.priority ?? bug.severity}</Badge>],
    ['Reproducibility', bug.reproducibility ?? '—'],
    ['Test case', bug.testCaseCode ? <span key="t" className="font-mono">{bug.testCaseCode}</span> : '—'],
    ['Status', <Badge key="st" tone={STATUS_TONE[bug.status]} className="capitalize">{bug.status}</Badge>],
    ['Reported', timeAgo(bug.createdAt)],
  ];

  return (
    <div className="mx-auto max-w-[860px] space-y-6 px-8 py-6 animate-fade-in">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-[17px] leading-snug font-semibold">{bug.title}</h2>
          {bug.category && <Badge className="mt-1.5" tone="danger">{bug.category}</Badge>}
          {bug.description && <p className="mt-1.5 text-[13px] whitespace-pre-wrap text-fg-2">{bug.description}</p>}
          {bug.note && <p className="mt-2 rounded-md border border-warning/40 bg-warning-soft px-2.5 py-1.5 text-[12px] whitespace-pre-wrap text-fg"><span className="font-semibold">Note: </span>{bug.note}</p>}
        </div>
        <IconButton label="Edit" onClick={onEdit}><Pencil size={14} /></IconButton>
        <IconButton label="Delete" onClick={() => void remove()}><Trash2 size={14} /></IconButton>
      </div>
      <div className="grid grid-cols-3 gap-px overflow-hidden rounded-xl border border-line bg-line">
        {meta.map(([k, v]) => <div key={k} className="bg-surface-1 px-3.5 py-2.5"><div className="text-[11.5px] text-fg-3">{k}</div><div className="mt-0.5 text-[13px]">{v}</div></div>)}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {bug.external ? (
          <Button icon={<ExternalLink size={14} />} onClick={() => void window.mobpilot.openExternal(bug.external!.url)}>Open in {bug.external.system === 'jira' ? 'Jira' : 'ClickUp'} · {bug.external.id}</Button>
        ) : (
          <>
            <Button variant="primary" icon={<Send size={14} />} loading={filing === 'jira'} disabled={!settings?.jira?.hasToken} title={settings?.jira?.hasToken ? '' : 'Configure Jira in Settings → Integrations'} onClick={() => void file('jira')}>File in Jira</Button>
            <Button icon={<Send size={14} />} loading={filing === 'clickup'} disabled={!settings?.clickup?.hasToken} title={settings?.clickup?.hasToken ? '' : 'Configure ClickUp in Settings → Integrations'} onClick={() => void file('clickup')}>File in ClickUp</Button>
          </>
        )}
        <div className="flex-1" />
        {bug.status !== 'closed'
          ? <Button variant="ghost" icon={<CheckCircle2 size={14} />} onClick={() => void setStatus('closed')}>Close</Button>
          : <Button variant="ghost" icon={<RotateCcw size={14} />} onClick={() => void setStatus('open')}>Reopen</Button>}
      </div>

      {bug.preconditions && <section><SectionTitle>Preconditions</SectionTitle><p className="text-[13px] whitespace-pre-wrap text-fg-2">{bug.preconditions}</p></section>}
      {bug.testData && <section><SectionTitle>Test data</SectionTitle><pre className="rounded-lg bg-surface-2 p-3 font-mono text-[12px] whitespace-pre-wrap">{bug.testData}</pre></section>}
      <section>
        <SectionTitle>Steps to reproduce</SectionTitle>
        <ol className="space-y-1.5">
          {bug.steps.map((s, i) => <li key={i} className="flex gap-3 text-[13px]"><span className="w-5 shrink-0 text-right font-mono text-fg-3">{i + 1}.</span><span>{s}</span></li>)}
        </ol>
      </section>
      <div className="grid grid-cols-2 gap-3">
        <section className="rounded-xl border border-success/25 bg-success-soft/40 p-3.5"><SectionTitle>Expected</SectionTitle><p className="text-[13px] whitespace-pre-wrap">{bug.expected || '—'}</p></section>
        <section className="rounded-xl border border-danger/25 bg-danger-soft/40 p-3.5"><SectionTitle>Actual</SectionTitle><p className="text-[13px] whitespace-pre-wrap">{bug.actual || '—'}</p></section>
      </div>
      <section><SectionTitle>Environment</SectionTitle><p className="font-mono text-[12px] whitespace-pre-wrap text-fg-2">{bug.environment}</p></section>
      {bug.attachments.length > 0 && (
        <section>
          <SectionTitle>Evidence</SectionTitle>
          <EvidenceStrip projectId={project.id} ids={bug.attachments} region={bug.region} skipAnnotated={!!bug.region} />
        </section>
      )}
    </div>
  );
}

function BugForm({ project, bug, surface, onDone }: { project: Project; bug?: Bug; surface?: Surface; onDone: (id?: string) => void }) {
  const split = hasAppAndWeb(project);
  const [d, setD] = useState(() => ({
    surface: bug ? bugSurface(bug, project) : surface ?? 'app' as Surface,
    title: bug?.title ?? '', severity: bug?.severity ?? 'Medium', priority: bug?.priority ?? bug?.severity ?? 'Medium',
    reproducibility: bug?.reproducibility ?? 'Always', preconditions: bug?.preconditions ?? '', testData: bug?.testData ?? '',
    steps: (bug?.steps ?? []).join('\n'), expected: bug?.expected ?? '', actual: bug?.actual ?? '', testCaseCode: bug?.testCaseCode ?? '',
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const set = <K extends keyof typeof d>(k: K, v: (typeof d)[K]) => setD((x) => ({ ...x, [k]: v }));
  const stepList = d.steps.split('\n').map((s) => s.trim()).filter(Boolean);
  const v = useValidation({
    title: first(rules.required(d.title, 'Title'), rules.max(d.title, LIMITS.title, 'Title')),
    steps: stepList.length === 0 ? 'Add the steps to reproduce (one per line)'
      : stepList.length > LIMITS.steps ? `At most ${LIMITS.steps} steps`
        : stepList.some((s) => s.length > LIMITS.step) && `Each step must be under ${LIMITS.step.toLocaleString()} characters`,
    expected: first(rules.required(d.expected, 'Expected result'), rules.max(d.expected, LIMITS.longText, 'Expected result')),
    actual: first(rules.required(d.actual, 'Actual result'), rules.max(d.actual, LIMITS.longText, 'Actual result')),
    preconditions: rules.max(d.preconditions, LIMITS.longText, 'Preconditions'),
    testData: rules.max(d.testData, LIMITS.longText, 'Test data'),
    testCaseCode: d.testCaseCode.trim() !== '' && !/^TC_[A-Z0-9]+_\d{2,4}$/.test(d.testCaseCode.trim()) && 'Format TC_<MODULE>_<NNN>, e.g. TC_LOGIN_001',
  });
  const save = async () => {
    if (!v.check()) return;
    setBusy(true); setError(null);
    try {
      const body = { ...d, surface: split ? d.surface : undefined, steps: d.steps.split('\n').map((s) => s.replace(/^\s*\d+[.)]\s*/, '').trim()).filter(Boolean), testCaseCode: d.testCaseCode || undefined, preconditions: d.preconditions || undefined, testData: d.testData || undefined };
      const saved = bug ? await put<Bug>(`/projects/${project.id}/bugs/${bug.id}`, body) : await post<Bug>(`/projects/${project.id}/bugs`, body);
      invalidate(keys.bugs(project.id)); invalidate(keys.summary(project.id));
      onDone(saved.id);
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-4">
      <Field label="Title" required error={v.err('title')} hint='"[Module] what is wrong, when", e.g. "[Checkout] Total ignores discount code after changing quantity"'><Input value={d.title} onChange={(e) => set('title', e.target.value)} /></Field>
      {split && (
        <Field label="Where is the bug?" required>
          <Select value={d.surface} onChange={(e) => set('surface', e.target.value as Surface)} aria-label="Where is the bug?">
            <option value="app">App (Android)</option>
            <option value="web">Web (web version or admin panel)</option>
          </Select>
        </Field>
      )}
      <div className="grid grid-cols-4 gap-3">
        <Field label="Severity" required><Select value={d.severity} onChange={(e) => set('severity', e.target.value as Priority)}>{PRIORITIES.map((p) => <option key={p}>{p}</option>)}</Select></Field>
        <Field label="Priority" required><Select value={d.priority} onChange={(e) => set('priority', e.target.value as Priority)}>{PRIORITIES.map((p) => <option key={p}>{p}</option>)}</Select></Field>
        <Field label="Reproducibility" required><Select value={d.reproducibility} onChange={(e) => set('reproducibility', e.target.value as 'Always')}><option>Always</option><option>Intermittent</option><option>Once</option></Select></Field>
        <Field label="Test case" error={v.err('testCaseCode')}><Input value={d.testCaseCode} onChange={(e) => set('testCaseCode', e.target.value.toUpperCase())} placeholder="TC_LOGIN_001" className="font-mono" /></Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Preconditions" error={v.err('preconditions')}><Textarea rows={2} value={d.preconditions} onChange={(e) => set('preconditions', e.target.value)} /></Field>
        <Field label="Test data" error={v.err('testData')}><Textarea rows={2} value={d.testData} onChange={(e) => set('testData', e.target.value)} className="font-mono text-[12px]" /></Field>
      </div>
      <Field label="Steps to reproduce" required error={v.err('steps')} hint="One step per line, starting from app launch / URL."><Textarea rows={5} value={d.steps} onChange={(e) => set('steps', e.target.value)} /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Expected" required error={v.err('expected')}><Textarea rows={2} value={d.expected} onChange={(e) => set('expected', e.target.value)} /></Field>
        <Field label="Actual" required error={v.err('actual')}><Textarea rows={2} value={d.actual} onChange={(e) => set('actual', e.target.value)} /></Field>
      </div>
      <ErrorNote error={error} />
      <div className="flex items-center justify-end gap-2">{v.count > 0 && <span className="mr-auto text-[12px] text-danger">Fix {v.count} field{v.count > 1 ? 's' : ''}</span>}<Button variant="ghost" onClick={() => onDone()}>Cancel</Button><Button variant="primary" loading={busy} onClick={() => void save()}>Save</Button></div>
    </div>
  );
}
