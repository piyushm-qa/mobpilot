import { useCallback, useEffect, useMemo, useState } from 'react';
import { Bug as BugIcon, BugPlay, CheckCircle2, Combine, ExternalLink, FileDown, Globe, Pencil, Plug, Plus, RotateCcw, Send, Smartphone, Trash2, X } from 'lucide-react';
import { COMMON_BUG, LIMITS, bugCaseCodes, bugSurface, findBug, hasAppAndWeb, isCommonBug, lastRetest, reopenStatus, type Bug, type BugStatus, type Priority, type Project, type Surface } from '@mobpilot/shared';
import { apiUrl, del, download, post, put } from '../../lib/api';
import { keys, useActivePass, useBugs, useSettings } from '../../lib/data';
import { PassBanner, RETEST_ROW_LABEL, RETEST_TONE, RetestDialog, RetestHistory } from './Retest';
import { invalidate } from '../../lib/query';
import { cx, plural, timeAgo } from '../../lib/format';
import { first, rules, useValidation } from '../../lib/validate';
import { Badge, Button, Dialog, EmptyState, ErrorNote, Field, IconButton, Input, PageHeader, SectionTitle, Select, Skeleton, Tabs, Textarea, confirmDialog, toast, type Tone } from '../../ui';
import { PRIORITY_TONE } from './TestCasesView';
import { EvidenceStrip, bugRegions } from './Evidence';
import { BugPlaces, MergeDialog, MergeSuggestion, placesOutcome, useMergeSuggestions } from './CommonBug';
import { useApp } from '../../store/app';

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
  // A bug that was merged is found through the common bug it is part of now.
  const current = (sel ? findBug(all, sel) : undefined) ?? list[0];

  // Only once the bugs are loaded: a bug picked by a link must not be dropped while the list is still empty.
  useEffect(() => { if (bugs.data && sel && !findBug(all, sel)) setSel(null); }, [all, sel, bugs.data]);
  const tabCount = (t: Surface): number => everything.filter((b) => bugSurface(b, project) === t).length;
  // A link from a pass report selects that bug, whatever tab or filter was on.
  const linked = useApp((s) => s.bugId);
  useEffect(() => { if (linked) { setTab('all'); setFilter('all'); setSel(linked); } }, [linked]);

  // Retest: one bug from its panel, or the open bugs of this tab. One pass at a time per project.
  const [retest, setRetest] = useState<Bug[] | null>(null);
  const passRunning = !!useActivePass(project.id).data;
  const openBugs = all.filter((b) => b.status !== 'closed');
  const retestBlocked = passRunning ? 'A retest or regression pass is running: wait for it to finish or stop it.' : undefined;

  // Merging bugs that are one problem: the ones the user ticks, or a group that looks alike.
  const [picking, setPicking] = useState<Set<string> | null>(null);
  const [merging, setMerging] = useState<Bug[] | null>(null);
  const closeMerge = useCallback(() => setMerging(null), []);
  const suggestions = useMergeSuggestions(project, all);
  const suggested = suggestions.groups[0];
  const pick = (id: string): void => setPicking((cur) => { const n = new Set(cur); if (!n.delete(id)) n.add(id); return n; });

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
          <Button icon={<BugPlay size={14} />} disabled={!openBugs.length || passRunning} onClick={() => setRetest(openBugs)}
 title={retestBlocked ?? (openBugs.length ? `The agent retests the ${openBugs.length} open and filed ${split && tab !== 'all' ? `${tab} ` : ''}bug${openBugs.length === 1 ? '' : 's'} and closes each one that is fixed` : 'There are no open bugs to retest')}>
            Retest open bugs
          </Button>
          <Button variant="primary" icon={<Plus size={14} />} onClick={() => setEditing('new')}>Report bug</Button>
        </>} />
      <PassBanner project={project} />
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
                  <button key={f} type="button" onClick={() => setFilter(f)} className={cx('rounded-tag px-2 py-1 text-caption capitalize', filter === f ? 'bg-surface-3 text-fg' : 'text-fg-3 hover:text-fg-2')}>
                    {f} <span className="text-fg-3">{f === 'all' ? all.length : all.filter((b) => b.status === f).length}</span>
                  </button>
                ))}
                {!picking && all.length > 1 && (
                  <button type="button" onClick={() => setPicking(new Set())} disabled={passRunning}
                    title={passRunning ? 'A retest or regression pass is running: merge bugs when it has finished.' : 'Merge bugs that are the same problem into one common bug'}
                    className="ml-auto flex items-center gap-1 rounded-tag px-2 py-1 text-caption text-fg-3 hover:text-fg-2 disabled:text-fg-disabled"><Combine size={13} />Merge</button>
                )}
              </div>
              {picking ? (
                <div className="flex items-center gap-2 border-b border-line bg-accent-soft px-4 py-2">
                  <span className="min-w-0 flex-1 text-label">{picking.size ? `${plural(picking.size, 'bug')} selected` : 'Select the bugs that are the same problem'}</span>
                  <Button size="sm" variant="ghost" onClick={() => setPicking(null)}>Cancel</Button>
                  <Button size="sm" variant="primary" disabled={picking.size < 2} onClick={() => setMerging(all.filter((b) => picking.has(b.id)))}>Merge</Button>
                </div>
              ) : suggested && !passRunning ? (
                <MergeSuggestion group={suggested} more={suggestions.groups.length - 1} onReview={() => setMerging(suggested)} onDismiss={() => suggestions.dismiss(suggested)} />
              ) : null}
              <div className="min-h-0 flex-1 overflow-y-auto">
                {list.length === 0 && <p className="px-4 py-6 text-center text-label text-fg-3">{all.length === 0 ? `No ${tab === 'web' ? 'web' : 'app'} bugs reported.` : `No ${filter} bugs here.`}</p>}
                {list.map((b) => {
                  const common = isCommonBug(b);
                  const r = common ? undefined : lastRetest(b);
                  const places = common ? placesOutcome(b) : undefined;
                  const codes = bugCaseCodes(b);
                  return (
                    <button key={b.id} type="button" onClick={() => (picking ? pick(b.id) : setSel(b.id))} aria-pressed={picking ? picking.has(b.id) : undefined}
                      className={cx('block w-full border-b border-line px-4 py-3 text-left', (picking ? picking.has(b.id) : current?.id === b.id) ? 'bg-surface-1 shadow-[inset_3px_0_0_var(--accent)]' : 'hover:bg-surface-2')}>
                      <div className="flex items-start gap-2.5">
                        {picking && <input type="checkbox" tabIndex={-1} aria-hidden="true" readOnly className="pointer-events-none mt-1 accent-[var(--accent)]" checked={picking.has(b.id)} />}
                        <div className="line-clamp-2 text-body-s font-medium">{b.title}</div>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        {common && <Badge tone="accent">{COMMON_BUG} · {plural(b.places!.length, 'place')}</Badge>}
                        <Badge tone={PRIORITY_TONE[b.severity]}>{b.severity}</Badge>
                        <Badge tone={STATUS_TONE[b.status]} className="capitalize">{b.status}</Badge>
                        {split && tab === 'all' && <Badge>{bugSurface(b, project) === 'web' ? 'Web' : 'App'}</Badge>}
                        {r && <span title={`Last retest ${timeAgo(r.at)}: ${r.note}`}><Badge tone={RETEST_TONE[r.result]}>{RETEST_ROW_LABEL[r.result]}</Badge></span>}
                        {places && <Badge tone={places.tone}>{places.text}</Badge>}
                        {codes[0] && <span className="font-mono text-caption text-fg-3" title={codes.length > 1 ? codes.join(', ') : undefined}>{codes[0]}{codes.length > 1 ? ` +${codes.length - 1}` : ''}</span>}
                        <span className="ml-auto text-caption text-fg-3">{timeAgo(b.createdAt)}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="min-h-0 overflow-y-auto bg-surface-1">{current && list.length > 0 && <BugDetail key={current.id} project={project} bug={current} onEdit={() => setEditing(current)}
              onRetest={() => setRetest([current])} retestBlocked={retestBlocked} />}</div>
          </div>
        )}
      <Dialog open={!!editing} onClose={() => setEditing(null)} width={820} title={editing === 'new' ? 'Report a bug' : 'Edit bug'}>
        {editing && <BugForm project={project} bug={editing === 'new' ? undefined : editing} surface={tab === 'all' ? undefined : tab} onDone={(id) => { setEditing(null); if (id) setSel(id); }} />}
      </Dialog>
      <RetestDialog project={project} bugs={retest ?? []} open={!!retest} onClose={() => setRetest(null)} />
      <MergeDialog project={project} bugs={merging} onClose={closeMerge}
        onMerged={(b) => { setMerging(null); setPicking(null); setSel(b.id); invalidate(keys.bugs(project.id)); invalidate(keys.summary(project.id)); }} />
    </div>
  );
}

function BugDetail({ project, bug, onEdit, onRetest, retestBlocked }: { project: Project; bug: Bug; onEdit: () => void; onRetest: () => void; retestBlocked?: string }) {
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
    const body = isCommonBug(bug) ? `It is a common bug: all ${bug.places!.length} places go with it. To keep some of them, split them off first.` : undefined;
    if (!(await confirmDialog({ title: 'Delete this bug?', ...(body ? { body } : {}), danger: true, confirmLabel: 'Delete' }))) return;
    await del(`/projects/${project.id}/bugs/${bug.id}`).catch((e) => toast.error(e));
    refresh();
  };

  const meta: [string, React.ReactNode][] = [
    ['Severity', <Badge key="s" tone={PRIORITY_TONE[bug.severity]}>{bug.severity}</Badge>],
    ['Priority', <Badge key="p" tone={PRIORITY_TONE[bug.priority ?? bug.severity]}>{bug.priority ?? bug.severity}</Badge>],
    ['Reproducibility', bug.reproducibility ?? '—'],
    [bugCaseCodes(bug).length > 1 ? 'Test cases' : 'Test case', bugCaseCodes(bug).length ? <span key="t" className="font-mono">{bugCaseCodes(bug).join(', ')}</span> : '—'],
    ['Status', <Badge key="st" tone={STATUS_TONE[bug.status]} className="capitalize">{bug.status}</Badge>],
    ['Reported', timeAgo(bug.createdAt)],
  ];

  return (
    // Wide pane: the report in the main column and, past a full-height rule, a side column with its
    // details, filing actions and environment. Narrow pane: one column in the same order. Rules
    // divide the sections.
    <div className="@container flex min-h-full flex-col animate-fade-in">
      <div className="grid flex-1 @5xl:grid-cols-[minmax(0,1fr)_340px] @5xl:grid-rows-[auto_1fr]">
        <div className="flex items-start gap-3 px-8 py-6 @5xl:col-start-1 @5xl:row-start-1">
          <div className="min-w-0 flex-1">
            <h2 className="text-title leading-snug font-semibold">{bug.title}</h2>
            {(bug.category || isCommonBug(bug)) && (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {isCommonBug(bug) && <Badge tone="accent">{COMMON_BUG} · {plural(bug.places!.length, 'place')}</Badge>}
                {bug.category && <Badge tone="danger">{bug.category}</Badge>}
              </div>
            )}
            {bug.description && <p className="mt-1.5 text-body-s whitespace-pre-wrap text-fg-2">{bug.description}</p>}
            {bug.note && <p className="mt-2 rounded-tag border border-warning/40 bg-warning-soft px-2.5 py-1.5 text-caption whitespace-pre-wrap text-fg"><span className="font-semibold">Note: </span>{bug.note}</p>}
          </div>
          <IconButton label="Edit" onClick={onEdit}><Pencil size={14} /></IconButton>
          <IconButton label="Delete" onClick={() => void remove()}><Trash2 size={14} /></IconButton>
        </div>

        <aside className="border-t border-line px-8 py-6 @5xl:col-start-2 @5xl:row-span-2 @5xl:row-start-1 @5xl:border-t-0 @5xl:border-l @5xl:px-6">
          <div className="space-y-6 @5xl:sticky @5xl:top-6">
            <section>
              <SectionTitle>Details</SectionTitle>
              <dl className="divide-y divide-line overflow-hidden rounded-card border border-line">
                {meta.map(([k, v]) => (
                  <div key={k} className="flex min-h-11 items-center justify-between gap-3 px-3.5 py-2">
                    <dt className="text-caption text-fg-3">{k}</dt>
                    <dd className="text-right text-body-s">{v}</dd>
                  </div>
                ))}
              </dl>
            </section>
            <section><SectionTitle>Environment</SectionTitle><p className="font-mono text-caption break-words whitespace-pre-wrap text-fg-2">{bug.environment}</p></section>
            <BugActions bug={bug} filing={filing} jira={!!settings?.jira?.hasToken} clickup={!!settings?.clickup?.hasToken}
              onFile={(system) => void file(system)} onStatus={(status) => void setStatus(status)} onRetest={onRetest} retestBlocked={retestBlocked} />
          </div>
        </aside>

        <div className="divide-y divide-line border-t border-line @5xl:col-start-1 @5xl:row-start-2">
          {bug.preconditions && <section className="px-8 py-6"><SectionTitle>Preconditions</SectionTitle><p className="text-body-s whitespace-pre-wrap text-fg-2">{bug.preconditions}</p></section>}
          {bug.testData && <section className="px-8 py-6"><SectionTitle>Test data</SectionTitle><pre className="rounded-control bg-surface-2 p-3 font-mono text-caption whitespace-pre-wrap">{bug.testData}</pre></section>}
          <section className="px-8 py-6">
            <SectionTitle>Steps to reproduce</SectionTitle>
            <ol className="space-y-1.5">
              {bug.steps.map((s, i) => <li key={i} className="flex gap-3 text-body-s"><span className="w-5 shrink-0 text-right font-mono text-fg-3">{i + 1}.</span><span>{s}</span></li>)}
            </ol>
          </section>
          <section className="grid grid-cols-2 gap-3 px-8 py-6">
            <div className="rounded-tile border border-success/25 bg-success-soft/40 p-3.5"><SectionTitle>Expected</SectionTitle><p className="text-body-s whitespace-pre-wrap">{bug.expected || '—'}</p></div>
            <div className="rounded-tile border border-danger/25 bg-danger-soft/40 p-3.5"><SectionTitle>Actual</SectionTitle><p className="text-body-s whitespace-pre-wrap">{bug.actual || '—'}</p></div>
          </section>
          <BugPlaces project={project} bug={bug} onChanged={refresh} />
          {/* A common bug's evidence is shown with its places. */}
          {bug.attachments.length > 0 && !isCommonBug(bug) && (
            <section className="px-8 py-6">
              <SectionTitle>Evidence</SectionTitle>
              <EvidenceStrip projectId={project.id} ids={bug.attachments} regions={bugRegions(bug)} skipAnnotated={bugRegions(bug).length > 0} />
            </section>
          )}
          <RetestHistory project={project} bug={bug} />
        </div>
      </div>
    </div>
  );
}

/**
 * A bug's actions, under its details: file it in the tracker(s) that are set up (the first one is
 * the primary button), or connect one in Settings → Integrations; then close or reopen it.
 */
function BugActions({ bug, filing, jira, clickup, onFile, onStatus, onRetest, retestBlocked }: {
  bug: Bug; filing: string | null; jira: boolean; clickup: boolean;
  onFile: (system: 'jira' | 'clickup') => void; onStatus: (status: BugStatus) => void;
  onRetest: () => void; retestBlocked?: string;
}) {
  const go = useApp((s) => s.go);
  // Places found after the ticket was made: the developers do not see them there.
  const added = bug.external && isCommonBug(bug) ? bug.places!.length - (bug.external.places ?? 1) : 0;
  const trackers = ([['jira', 'Jira', jira], ['clickup', 'ClickUp', clickup]] as const).filter(([, , on]) => on);
  return (
    <section className="space-y-2 border-t border-line pt-6">
      {bug.external ? (
        <Button className="w-full" icon={<ExternalLink size={14} />} onClick={() => void window.mobpilot.openExternal(bug.external!.url)}>
          Open in {bug.external.system === 'jira' ? 'Jira' : 'ClickUp'} · {bug.external.id}
        </Button>
      ) : trackers.length ? trackers.map(([system, name], i) => (
        <Button key={system} className="w-full" variant={i === 0 ? 'primary' : 'secondary'} icon={<Send size={14} />} loading={filing === system} disabled={filing !== null} onClick={() => onFile(system)}>
          File in {name}
        </Button>
      )) : (
        <>
          <Button className="w-full" icon={<Plug size={14} />} onClick={() => go('settings', { settingsSection: 'integrations' })}>Connect Jira or ClickUp</Button>
          <p className="text-caption text-fg-3">Add a Jira or ClickUp token in Settings → Integrations to file bugs from here.</p>
        </>
      )}
      {added > 0 && <p className="text-caption text-fg-3">{plural(added, 'place')} added since it was filed. Update the ticket in {bug.external!.system === 'jira' ? 'Jira' : 'ClickUp'}.</p>}
      <Button className="w-full" variant="outline" icon={<BugPlay size={14} />} disabled={!!retestBlocked} onClick={onRetest}
 title={retestBlocked ?? 'The developers fixed it? The agent follows the steps again and closes the bug when the fix holds.'}>Retest bug</Button>
      {bug.status !== 'closed'
        ? <Button className="w-full" variant="outline" icon={<CheckCircle2 size={14} />} onClick={() => onStatus('closed')}>Close bug</Button>
        : <Button className="w-full" variant="outline" icon={<RotateCcw size={14} />} onClick={() => onStatus(reopenStatus(bug))}>Reopen bug</Button>}
    </section>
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
            <option value="app">App</option>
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
        <Field label="Test data" error={v.err('testData')}><Textarea rows={2} value={d.testData} onChange={(e) => set('testData', e.target.value)} className="font-mono" /></Field>
      </div>
      <Field label="Steps to reproduce" required error={v.err('steps')} hint="One step per line, starting from app launch / URL."><Textarea rows={5} value={d.steps} onChange={(e) => set('steps', e.target.value)} /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Expected" required error={v.err('expected')}><Textarea rows={2} value={d.expected} onChange={(e) => set('expected', e.target.value)} /></Field>
        <Field label="Actual" required error={v.err('actual')}><Textarea rows={2} value={d.actual} onChange={(e) => set('actual', e.target.value)} /></Field>
      </div>
      <ErrorNote error={error} />
      <div className="flex items-center justify-end gap-2">{v.count > 0 && <span className="mr-auto text-caption text-danger">Fix {v.count} field{v.count > 1 ? 's' : ''}</span>}<Button variant="ghost" onClick={() => onDone()}>Cancel</Button><Button variant="primary" loading={busy} onClick={() => void save()}>Save</Button></div>
    </div>
  );
}
