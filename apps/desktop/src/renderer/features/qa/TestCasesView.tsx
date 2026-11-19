import { useMemo, useState } from 'react';
import { Download, ListChecks, Plus, Search, Trash2, X } from 'lucide-react';
import { LIMITS, type Priority, type Project, type TestCase, type TestCaseStatus } from '@mobpilot/shared';
import { del, download, post, put } from '../../lib/api';
import { keys, useTestCases } from '../../lib/data';
import { invalidate } from '../../lib/query';
import { cx, timeAgo } from '../../lib/format';
import { first, rules, useValidation } from '../../lib/validate';
import { Badge, Button, Dialog, EmptyState, ErrorNote, Field, FieldError, IconButton, Input, PageHeader, Select, Skeleton, Textarea, confirmDialog, toast, type Tone } from '../../ui';

export const TC_STATUS_TONE: Record<TestCaseStatus, Tone> = { draft: 'neutral', pending: 'info', passed: 'success', failed: 'danger', blocked: 'warning' };
export const PRIORITY_TONE: Record<Priority, Tone> = { Critical: 'danger', High: 'warning', Medium: 'info', Low: 'neutral' };
const TYPES: TestCase['type'][] = ['Functional', 'UI', 'Negative', 'Regression', 'Smoke', 'Accessibility', 'Performance'];
const PRIORITIES: Priority[] = ['Critical', 'High', 'Medium', 'Low'];
const STATUSES: TestCaseStatus[] = ['draft', 'pending', 'passed', 'failed', 'blocked'];

export function TestCasesView({ project }: { project: Project }) {
  const cases = useTestCases(project.id);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<TestCaseStatus | ''>('');
  const [priority, setPriority] = useState<Priority | ''>('');
  const [module, setModule] = useState('');
  const [open, setOpen] = useState<TestCase | 'new' | null>(null);
  const [exporting, setExporting] = useState(false);
  const exportCsv = async (): Promise<void> => {
    setExporting(true);
    try {
      await download(`/projects/${project.id}/testcases.csv`, `${project.name}-test-cases.csv`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setExporting(false);
    }
  };

  const all = cases.data ?? [];
  const modules = useMemo(() => [...new Set(all.map((c) => c.module))].sort(), [all]);
  const list = useMemo(() => {
    const f = q.toLowerCase();
    return all
      .filter((c) => (!status || c.status === status) && (!priority || c.priority === priority) && (!module || c.module === module))
      .filter((c) => !f || `${c.code} ${c.title} ${c.steps.join(' ')}`.toLowerCase().includes(f))
      .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  }, [all, q, status, priority, module]);
  const counts = STATUSES.map((s) => [s, all.filter((c) => c.status === s).length] as const);

  return (
    <div className="flex h-full flex-col">
      <PageHeader icon={<ListChecks size={17} />} title="Test cases" subtitle={`${all.length} cases · written to manual-QA standard, executable by anyone`}
        actions={<>
          {/* Fetched with the token in a header and saved from a local blob: a link to the API would navigate the window, which the app blocks. */}
          <Button icon={<Download size={14} />} disabled={!all.length || exporting} loading={exporting} onClick={() => void exportCsv()}>Export CSV</Button>
          <Button variant="primary" icon={<Plus size={14} />} onClick={() => setOpen('new')}>Add case</Button>
        </>} />
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-6 py-2.5">
        <div className="relative w-64">
          <Search size={13} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-fg-3" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search code, title, steps…" className="h-7 pl-8 text-[12px]" />
        </div>
        <Select value={module} onChange={(e) => setModule(e.target.value)} className="h-7 w-32 text-[12px]"><option value="">All modules</option>{modules.map((m) => <option key={m}>{m}</option>)}</Select>
        <Select value={priority} onChange={(e) => setPriority(e.target.value as Priority | '')} className="h-7 w-32 text-[12px]"><option value="">Any priority</option>{PRIORITIES.map((p) => <option key={p}>{p}</option>)}</Select>
        <div className="ml-2 flex items-center gap-1">
          {counts.map(([s, n]) => (
            <button key={s} type="button" onClick={() => setStatus(status === s ? '' : s)}
              className={cx('rounded-md px-2 py-1 text-[12px] capitalize transition-colors', status === s ? 'bg-surface-3 text-fg' : 'text-fg-3 hover:text-fg-2')}>
              {s} <span className="text-fg-3">{n}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {cases.loading && !cases.data && <div className="space-y-2 p-6">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-10" />)}</div>}
        {cases.data && all.length === 0 && (
          <EmptyState icon={<ListChecks size={20} />} title="No test cases yet"
            body="Start a Kickoff or Explore session in Studio and the agent writes them, or add one by hand." action={<Button variant="primary" icon={<Plus size={14} />} onClick={() => setOpen('new')}>Add case</Button>} />
        )}
        {list.length > 0 && (
          <table className="w-full border-collapse text-[12.5px]">
            <thead className="sticky top-0 z-10 bg-surface-1 text-left text-[11.5px] text-fg-3">
              <tr className="border-b border-line">
                <th className="w-[150px] px-6 py-2 font-medium">Code</th><th className="py-2 font-medium">Title</th><th className="w-[110px] py-2 font-medium">Type</th>
                <th className="w-[90px] py-2 font-medium">Priority</th><th className="w-[90px] py-2 font-medium">Status</th><th className="w-[90px] py-2 pr-6 font-medium">Updated</th>
              </tr>
            </thead>
            <tbody>
              {list.map((c) => (
                <tr key={c.id} onClick={() => setOpen(c)} className="cursor-default border-b border-line hover:bg-surface-1">
                  <td className="px-6 py-2.5 font-mono text-[12px] text-fg-2">{c.code}</td>
                  <td className="py-2.5 pr-4"><div className="line-clamp-1 font-medium">{c.title}</div>{c.status !== 'passed' && c.actual && <div className="line-clamp-1 text-[12px] text-fg-3">{c.actual}</div>}</td>
                  <td className="py-2.5 text-fg-2">{c.type}</td>
                  <td className="py-2.5"><Badge tone={PRIORITY_TONE[c.priority]}>{c.priority}</Badge></td>
                  <td className="py-2.5"><Badge tone={TC_STATUS_TONE[c.status]} dot className="capitalize">{c.status}</Badge></td>
                  <td className="py-2.5 pr-6 text-fg-3">{timeAgo(c.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <Dialog open={!!open} onClose={() => setOpen(null)} width={720} title={open === 'new' ? 'New test case' : open ? `${open.code} · ${open.title}` : ''}>
        {open && <TestCaseForm project={project} tc={open === 'new' ? undefined : open} onDone={() => setOpen(null)} />}
      </Dialog>
    </div>
  );
}

function TestCaseForm({ project, tc, onDone }: { project: Project; tc?: TestCase; onDone: () => void }) {
  const [d, setD] = useState(() => ({
    title: tc?.title ?? '', module: tc?.module ?? project.module, type: tc?.type ?? 'Functional', priority: tc?.priority ?? 'Medium',
    preconditions: tc?.preconditions ?? '', testData: tc?.testData ?? '', steps: tc?.steps.length ? tc.steps : [''], expected: tc?.expected ?? '',
    status: tc?.status ?? 'pending', actual: tc?.actual ?? '',
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const set = <K extends keyof typeof d>(k: K, v: (typeof d)[K]) => setD((x) => ({ ...x, [k]: v }));

  const v = useValidation({
    title: first(rules.required(d.title, 'Title'), rules.max(d.title, LIMITS.title, 'Title')),
    preconditions: rules.max(d.preconditions, LIMITS.longText, 'Preconditions'),
    testData: rules.max(d.testData, LIMITS.longText, 'Test data'),
    module: first(rules.required(d.module, 'Module'), d.module.length > 12 && 'Module must be at most 12 characters'),
    steps: !d.steps.some((s) => s.trim()) ? 'Add at least one step'
      : d.steps.length > LIMITS.steps ? `At most ${LIMITS.steps} steps — split it into several test cases`
        : (() => { const i = d.steps.findIndex((s) => s.length > LIMITS.step); return i >= 0 && `Step ${i + 1} is too long (max ${LIMITS.step.toLocaleString()} characters)`; })(),
    expected: first(rules.required(d.expected, 'Expected result'), rules.max(d.expected, LIMITS.longText, 'Expected result')),
    actual: first(tc && d.status === 'failed' && !d.actual.trim() && 'Describe what actually happened for a failed case', rules.max(d.actual, LIMITS.longText, 'Actual result')),
  });

  const save = async () => {
    if (!v.check()) return;
    setBusy(true); setError(null);
    try {
      const body = { ...d, steps: d.steps.map((s) => s.trim()).filter(Boolean), testData: d.testData || undefined, actual: d.actual || undefined };
      if (tc) await put(`/projects/${project.id}/testcases/${tc.id}`, body);
      else await post(`/projects/${project.id}/testcases`, { cases: [body] });
      invalidate(keys.testCases(project.id)); invalidate(keys.summary(project.id));
      toast('success', tc ? 'Test case saved' : 'Test case added');
      onDone();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!tc || !(await confirmDialog({ title: `Delete ${tc.code}?`, danger: true, confirmLabel: 'Delete' }))) return;
    await del(`/projects/${project.id}/testcases/${tc.id}`).catch((e) => toast.error(e));
    invalidate(keys.testCases(project.id)); invalidate(keys.summary(project.id));
    onDone();
  };

  return (
    <div className="space-y-4">
      <Field label="Title" required error={v.err('title')} hint='One verifiable behaviour, e.g. "Verify login is rejected for an unregistered email"'><Input value={d.title} onChange={(e) => set('title', e.target.value)} /></Field>
      <div className="grid grid-cols-4 gap-3">
        <Field label="Module" required error={v.err('module')}><Input value={d.module} onChange={(e) => set('module', e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} className="font-mono" disabled={!!tc} /></Field>
        <Field label="Type" required><Select value={d.type} onChange={(e) => set('type', e.target.value as TestCase['type'])}>{TYPES.map((t) => <option key={t}>{t}</option>)}</Select></Field>
        <Field label="Priority" required><Select value={d.priority} onChange={(e) => set('priority', e.target.value as Priority)}>{PRIORITIES.map((p) => <option key={p}>{p}</option>)}</Select></Field>
        <Field label="Status" required><Select value={d.status} onChange={(e) => set('status', e.target.value as TestCaseStatus)} className="capitalize">{STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}</Select></Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Preconditions" error={v.err('preconditions')}><Textarea rows={3} value={d.preconditions} onChange={(e) => set('preconditions', e.target.value)} placeholder="App installed, user logged out…" /></Field>
        <Field label="Test data" error={v.err('testData')}><Textarea rows={3} value={d.testData} onChange={(e) => set('testData', e.target.value)} placeholder="Email: qa.user+001@example.com" className="font-mono text-[12px]" /></Field>
      </div>
      <div className={v.err('steps') ? 'mp-invalid' : ''}>
        <span className="mb-1.5 flex items-center gap-0.5 text-[12px] font-medium text-fg-2">Steps<span className="text-danger">*</span></span>
        <div className="space-y-1.5">
          {d.steps.map((s, i) => (
            <div key={i} className="flex items-center gap-2">
              <span className="w-5 text-right font-mono text-[12px] text-fg-3">{i + 1}.</span>
              <Input value={s} onChange={(e) => set('steps', d.steps.map((x, j) => (j === i ? e.target.value : x)))} placeholder="Tap **Sign in**"
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); set('steps', [...d.steps.slice(0, i + 1), '', ...d.steps.slice(i + 1)]); } }} />
              <IconButton size="sm" label="Remove step" disabled={d.steps.length === 1} onClick={() => set('steps', d.steps.filter((_, j) => j !== i))}><X size={13} /></IconButton>
            </div>
          ))}
          <Button size="sm" variant="ghost" icon={<Plus size={13} />} onClick={() => set('steps', [...d.steps, ''])}>Add step</Button>
          {v.err('steps') && <FieldError>{v.err('steps')}</FieldError>}
        </div>
      </div>
      <Field label="Expected result" required error={v.err('expected')}><Textarea rows={2} value={d.expected} onChange={(e) => set('expected', e.target.value)} placeholder='Error "Invalid email or password" is shown under the form' /></Field>
      {tc && <Field label="Actual result" required={d.status === 'failed'} error={v.err('actual')}><Textarea rows={2} value={d.actual} onChange={(e) => set('actual', e.target.value)} /></Field>}
      <ErrorNote error={error} />
      <div className="flex items-center gap-2 pt-1">
        {tc && <Button variant="danger" icon={<Trash2 size={14} />} onClick={() => void remove()}>Delete</Button>}
        <div className="flex-1" />
        <Button variant="ghost" onClick={onDone}>Cancel</Button>
        {v.count > 0 && <span className="text-[12px] text-danger">Fix {v.count} field{v.count > 1 ? 's' : ''}</span>}
        <Button variant="primary" loading={busy} onClick={() => void save()}>Save</Button>
      </div>
    </div>
  );
}
