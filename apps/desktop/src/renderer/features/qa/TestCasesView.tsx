import { Fragment, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, Check, ChevronRight, ChevronsDownUp, ChevronsUpDown, Columns3, Download, Filter, Globe, Grid3x3, LayoutList, ListChecks, ListTree, Plus, RefreshCw, Smartphone, Sparkles, Search, Tags, Trash2, X } from 'lucide-react';
import { CASE_BASES, CASE_BASIS_LABEL, CASE_PLATFORMS, CASE_PLATFORM_LABEL, LIMITS, TEST_CASE_TYPES, casePlatform, isScopeDoc, modulePlatforms, onPlatformTab, splitsMobileAndWeb, testCaseCoverage, type CaseBasis, type CasePlatform, type Priority, type Project, type TestCase, type TestCaseStatus, type TestCaseType } from '@mobpilot/shared';
import { del, download, post, put } from '../../lib/api';
import { keys, useDocs, useGeneration, useRegeneration, useTestCases } from '../../lib/data';
import { invalidate } from '../../lib/query';
import { cx, timeAgo } from '../../lib/format';
import { first, rules, useValidation } from '../../lib/validate';
import { AgentConsole } from './AgentConsole';
import { GenerateDialog, GenerationBanner, RegenerateDialog, RegenerationBanner, RegenerationReview } from './Regenerate';
import { WaitingForAnswer } from './WaitingForAnswer';
import { Badge, Button, Dialog, EmptyState, ErrorNote, Field, FieldError, IconButton, Input, PageHeader, Select, Skeleton, Tabs, Textarea, confirmDialog, toast, type Tone } from '../../ui';

export const TC_STATUS_TONE: Record<TestCaseStatus, Tone> = { draft: 'neutral', pending: 'info', passed: 'success', failed: 'danger', blocked: 'warning' };
export const PRIORITY_TONE: Record<Priority, Tone> = { Critical: 'danger', High: 'warning', Medium: 'info', Low: 'neutral' };
const TYPES = TEST_CASE_TYPES;
const PRIORITIES: Priority[] = ['Critical', 'High', 'Medium', 'Low'];
const STATUSES: TestCaseStatus[] = ['draft', 'pending', 'passed', 'failed', 'blocked'];

export type SortKey = 'code' | 'title' | 'module' | 'type' | 'priority' | 'status' | 'updated';
export interface Sort { key: SortKey; dir: 'asc' | 'desc' }
const byCode = (a: TestCase, b: TestCase): number => a.code.localeCompare(b.code, undefined, { numeric: true });
/** Ascending order per column. Priority runs Critical → Low; status follows the workflow, failed first. */
const COMPARE: Record<SortKey, (a: TestCase, b: TestCase) => number> = {
  code: byCode,
  title: (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true }),
  module: (a, b) => a.module.localeCompare(b.module, undefined, { numeric: true }),
  type: (a, b) => TYPES.indexOf(a.type) - TYPES.indexOf(b.type),
  priority: (a, b) => PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority),
  status: (a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status),
  updated: (a, b) => a.updatedAt.localeCompare(b.updatedAt),
};
const STATUS_ORDER: TestCaseStatus[] = ['failed', 'blocked', 'pending', 'draft', 'passed'];

/** Sorts by the chosen column; ties keep code order so the list never jumps around. */
export function sortCases(cases: TestCase[], sort: Sort): TestCase[] {
  const k = sort.dir === 'asc' ? 1 : -1;
  return [...cases].sort((a, b) => k * COMPARE[sort.key](a, b) || byCode(a, b));
}

/** A column header that sorts: click for ascending, again for descending. */
function SortHeader({ label, k, sort, onSort, className, extra }: { label: string; k: SortKey; sort: Sort; onSort: (s: Sort) => void; className?: string; extra?: ReactNode }) {
  const active = sort.key === k;
  // Dates read best newest-first; everything else starts ascending.
  const first: Sort['dir'] = k === 'updated' ? 'desc' : 'asc';
  const Icon = !active ? ArrowUpDown : sort.dir === 'asc' ? ArrowUp : ArrowDown;
  return (
    <th className={cx('py-2 font-medium', className)} aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <span className="inline-flex items-center gap-1">
        <button type="button" onClick={() => onSort({ key: k, dir: active ? (sort.dir === 'asc' ? 'desc' : 'asc') : first })}
          className={cx('group inline-flex items-center gap-1 rounded hover:text-fg', active && 'text-fg')}>
          {label}
          <Icon size={12} className={cx(active ? 'opacity-100' : 'opacity-0 group-hover:opacity-60 group-focus-visible:opacity-60')} />
        </button>
        {extra}
      </span>
    </th>
  );
}

/** A small menu that opens under its button and closes on an outside click or Escape. */
function Popover({ label, button, children, align = 'left', active }: { label: string; button: ReactNode; children: (close: () => void) => ReactNode; align?: 'left' | 'right'; active?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key); };
  }, [open]);
  return (
    <div ref={ref} className="relative inline-flex">
      <button type="button" aria-label={label} aria-expanded={open} aria-haspopup="true" title={label} onClick={() => setOpen((o) => !o)}
        className={cx('inline-flex items-center gap-1 rounded-md transition-colors hover:text-fg', (open || active) && 'text-accent')}>
        {button}
      </button>
      {open && (
        <div role="menu" aria-label={label} className={cx('absolute top-full z-30 mt-1 min-w-[220px] rounded-lg border border-line bg-surface-2 p-1 text-[12.5px] font-normal text-fg shadow-xl', align === 'right' ? 'right-0' : 'left-0')}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

/** A compact filter select: sits in one row with the others instead of filling the width. */
function FilterSelect({ label, value, onChange, children, width }: { label: string; value: string; onChange: (v: string) => void; children: ReactNode; width: string }) {
  return (
    <div className={cx('shrink-0', width)}>
      <Select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={cx('h-7 text-[12px]', value && 'border-accent/60 text-fg')}>{children}</Select>
    </div>
  );
}

/** Columns the user can show or hide (Title is always shown). */
type ColumnKey = 'code' | 'module' | 'submodule' | 'role' | 'platform' | 'phase' | 'sowRef' | 'basis' | 'type' | 'priority' | 'status' | 'updated';
const COLUMNS: { key: ColumnKey; label: string }[] = [
  { key: 'code', label: 'Code' }, { key: 'module', label: 'Module' }, { key: 'submodule', label: 'Submodule' }, { key: 'role', label: 'Role' },
  { key: 'platform', label: 'Platform' }, { key: 'phase', label: 'Phase' }, { key: 'sowRef', label: 'SOW ref' }, { key: 'basis', label: 'Requirement' },
  { key: 'type', label: 'Type' }, { key: 'priority', label: 'Priority' }, { key: 'status', label: 'Status' }, { key: 'updated', label: 'Updated' },
];
const DEFAULT_COLUMNS: ColumnKey[] = ['code', 'module', 'phase', 'type', 'priority', 'status', 'updated'];
/** Columns of fields older cases don't have: hidden while no case in view has a value, so they never show a column of dashes. */
const DATA_COLUMNS = ['submodule', 'role', 'phase', 'sowRef', 'basis'] as const satisfies readonly ColumnKey[];
const COLUMNS_KEY = 'mp.testcases.columns';
function loadColumns(): ColumnKey[] {
  try {
    const v = JSON.parse(localStorage.getItem(COLUMNS_KEY) ?? 'null') as unknown;
    if (Array.isArray(v)) return COLUMNS.map((c) => c.key).filter((k) => v.includes(k));
  } catch { /* storage blocked or bad value: use the defaults */ }
  return DEFAULT_COLUMNS;
}

/** Module sections (open one module at a time) or one flat list. */
type ViewMode = 'modules' | 'list';
const VIEW_KEY = 'mp.testcases.view';
function loadView(): ViewMode {
  try { return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'modules'; } catch { return 'modules'; }
}

type PlatformTab = 'all' | 'app' | 'web';
const PLATFORM_TONE: Record<CasePlatform, Tone> = { app: 'info', web: 'success', both: 'neutral' };
const BASIS_TONE: Record<CaseBasis, Tone> = { sow: 'success', recommendation: 'info', clarification: 'warning' };
const BASIS_SHORT: Record<CaseBasis, string> = { sow: 'SOW', recommendation: 'QA recommendation', clarification: 'Needs clarification' };
const STATUS_DOT: Partial<Record<TestCaseStatus, string>> = { passed: 'bg-success', failed: 'bg-danger', blocked: 'bg-warning' };

/** "Phase 1", "Phase 2", "Phase 3+4" in their natural order. */
const byPhase = (a: string, b: string): number => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

/** A module's cases split by submodule, in the order they appear; cases without one come last. */
function bySubmodule(cases: TestCase[]): { name: string; cases: TestCase[] }[] {
  const by = new Map<string, TestCase[]>();
  for (const c of cases) {
    const k = c.submodule?.trim() ?? '';
    const g = by.get(k);
    if (g) g.push(c); else by.set(k, [c]);
  }
  const named = [...by].filter(([k]) => k).map(([name, cs]) => ({ name, cases: cs }));
  const rest = by.get('');
  return rest ? [...named, { name: '', cases: rest }] : named;
}

export function TestCasesView({ project }: { project: Project }) {
  const cases = useTestCases(project.id);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<TestCaseStatus | ''>('');
  const [priority, setPriority] = useState<Priority | ''>('');
  const [module, setModule] = useState('');
  const [type, setType] = useState<TestCaseType | ''>('');
  const [basis, setBasis] = useState<CaseBasis | ''>('');
  const [phase, setPhase] = useState('');
  const [coverageOpen, setCoverageOpen] = useState(false);
  const [generateOpen, setGenerateOpen] = useState(false);
  const [modulesOpen, setModulesOpen] = useState(false);
  const [columns, setColumns] = useState<ColumnKey[]>(loadColumns);
  const [mode, setModeState] = useState<ViewMode>(loadView);
  const setMode = (m: ViewMode): void => {
    setModeState(m);
    try { localStorage.setItem(VIEW_KEY, m); } catch { /* not saved; still applies now */ }
  };
  const toggleColumn = (k: ColumnKey): void => {
    const next = columns.includes(k) ? columns.filter((c) => c !== k) : COLUMNS.map((c) => c.key).filter((c) => c === k || columns.includes(c));
    setColumns(next);
    try { localStorage.setItem(COLUMNS_KEY, JSON.stringify(next)); } catch { /* not saved; still applies now */ }
  };
  // "Generate test cases" is offered only once a scope document (SOW, PRD, spec…) is uploaded.
  const scopeDocs = (useDocs(project.id).data ?? []).filter(isScopeDoc);
  const generation = useGeneration(project.id, 4000).data ?? null;
  const [open, setOpen] = useState<TestCase | 'new' | null>(null);
  const [exporting, setExporting] = useState(false);
  const [regenOpen, setRegenOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const regen = useRegeneration(project.id, 4000).data ?? null;
  // During a regeneration, mark the new cases it wrote.
  const marks = useMemo(() => {
    const m = new Map<string, 'New'>();
    if (regen) for (const c of regen.diff.added) m.set(c.id, 'New');
    return m;
  }, [regen]);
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

  const everything = cases.data ?? [];
  const platforms = useMemo(() => modulePlatforms(project, everything), [project, everything]);
  const platformOf = (c: TestCase): CasePlatform => casePlatform(c, platforms);
  // Mobile and Web tabs: an Android project with a web side, or any project whose cases cover both
  // (a web project whose scope of work also has a mobile app).
  const split = useMemo(() => splitsMobileAndWeb(project, everything.map((c) => casePlatform(c, platforms))), [project, everything, platforms]);
  const [tab, setTab] = useState<PlatformTab>('all');
  const all = useMemo(() => (!split || tab === 'all' ? everything : everything.filter((c) => onPlatformTab(casePlatform(c, platforms), tab))),
    [everything, split, tab, platforms]);
  const tabCount = (t: 'app' | 'web'): number => everything.filter((c) => onPlatformTab(casePlatform(c, platforms), t)).length;
  const guessed = [...platforms.values()].filter((p) => p.guessed).length;
  const name = (m: string): string | undefined => project.modules?.[m]?.name;

  const modules = useMemo(() => [...new Set(all.map((c) => c.module))].sort(), [all]);
  const moduleCounts = useMemo(() => all.reduce((m, c) => m.set(c.module, (m.get(c.module) ?? 0) + 1), new Map<string, number>()), [all]);
  const phases = useMemo(() => [...new Set(all.map((c) => c.phase).filter((p): p is string => !!p))].sort(byPhase), [all]);
  const hasBasis = useMemo(() => all.some((c) => c.basis), [all]);
  // Columns of the newer fields appear only once some case in view has them.
  const hasData = useMemo(() => new Set(DATA_COLUMNS.filter((k) => all.some((c) => c[k]))), [all]);
  // In module sections the module (and submodule) is the section heading, not a column.
  const show = (k: ColumnKey): boolean => columns.includes(k)
    && !((DATA_COLUMNS as readonly ColumnKey[]).includes(k) && !hasData.has(k as (typeof DATA_COLUMNS)[number]))
    && !(mode === 'modules' && (k === 'module' || k === 'submodule'));
  // A module or phase picked on another tab may not exist here.
  useEffect(() => { if (module && !modules.includes(module)) setModule(''); }, [module, modules]);
  useEffect(() => { if (phase && !phases.includes(phase)) setPhase(''); }, [phase, phases]);
  const [sort, setSort] = useState<Sort>({ key: 'code', dir: 'asc' });
  // Filtering a long list on every keystroke made typing lag: the list follows the search box a beat behind.
  const dq = useDeferredValue(q);
  const list = useMemo(() => {
    const f = dq.toLowerCase();
    return sortCases(all
      .filter((c) => (!status || c.status === status) && (!priority || c.priority === priority) && (!module || c.module === module) && (!type || c.type === type)
        && (!basis || c.basis === basis) && (!phase || c.phase === phase))
      .filter((c) => !f || `${c.code} ${c.title} ${c.module} ${project.modules?.[c.module]?.name ?? ''} ${c.submodule ?? ''} ${c.role ?? ''} ${c.sowRef ?? ''} ${c.steps.join(' ')}`.toLowerCase().includes(f)), sort);
  }, [all, dq, status, priority, module, type, basis, phase, sort, project.modules]);
  const counts = STATUSES.map((s) => [s, all.filter((c) => c.status === s).length] as const);
  const filtered = !!(q || status || priority || module || type || basis || phase);
  const clearFilters = (): void => { setQ(''); setStatus(''); setPriority(''); setModule(''); setType(''); setBasis(''); setPhase(''); };

  // ─── Module sections ──────────────────────────────────────────────────────
  // Modules in the order the agent wrote them (its module map), not alphabetically.
  const firstSeen = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of everything) { const cur = m.get(c.module); if (cur === undefined || c.createdAt < cur) m.set(c.module, c.createdAt); }
    return m;
  }, [everything]);
  const groups = useMemo(() => {
    const by = new Map<string, TestCase[]>();
    for (const c of list) { const g = by.get(c.module); if (g) g.push(c); else by.set(c.module, [c]); }
    return [...by]
      .sort(([a], [b]) => (firstSeen.get(a) ?? '').localeCompare(firstSeen.get(b) ?? '') || a.localeCompare(b, undefined, { numeric: true }))
      .map(([m, cs]) => ({ module: m, cases: cs, subs: bySubmodule(cs) }));
  }, [list, firstSeen]);
  const [opened, setOpened] = useState<Set<string>>(() => new Set());
  // Searching or filtering opens every module with a match; clearing closes them again. One module opens by itself.
  const filterKey = `${dq}|${status}|${priority}|${module}|${type}|${basis}|${phase}|${tab}|${cases.data ? 1 : 0}`;
  useEffect(() => {
    setOpened(new Set(filtered || groups.length === 1 ? groups.map((g) => g.module) : []));
  }, [filterKey]); // eslint-disable-line react-hooks/exhaustive-deps -- only when the filters change, not on every saved case
  const toggleModule = (m: string): void => setOpened((s) => { const n = new Set(s); if (n.has(m)) n.delete(m); else n.add(m); return n; });
  const allOpen = groups.length > 0 && groups.every((g) => opened.has(g.module));

  // Built only when the list or the columns change: the 4-second polls, dialogs and the agent bar
  // re-render this page often, and redrawing every row each time made it lag.
  const rows = useMemo(() => new Map(list.map((c) => [c.id, (
    <tr key={c.id} onClick={() => setOpen(c)} className="cursor-default border-b border-line hover:bg-surface-1">
      {show('code') && <td className={cx('py-2.5 font-mono text-[12px] whitespace-nowrap text-fg-2', mode === 'modules' ? 'pl-10' : 'pl-6')}>{c.code}</td>}
      <td className={cx('py-2.5 pr-4', show('code') ? 'pl-2' : mode === 'modules' ? 'pl-10' : 'pl-6')}>
        <div className="flex items-center gap-2">
          <span className="line-clamp-1 font-medium">{c.title}</span>
          {marks.get(c.id) && <Badge tone="success">{marks.get(c.id)}</Badge>}
          {!show('basis') && c.basis && c.basis !== 'sow' && <span className="shrink-0" title={CASE_BASES.find((b) => b.value === c.basis)?.hint}><Badge tone={BASIS_TONE[c.basis]}>{BASIS_SHORT[c.basis]}</Badge></span>}
        </div>
        {c.status !== 'passed' && c.actual && <div className="line-clamp-1 text-[12px] text-fg-3">{c.actual}</div>}
      </td>
      {show('module') && (
        <td className="py-2.5 pr-3">
          {name(c.module)
            ? <div className="min-w-0"><div className="line-clamp-1 text-fg-2" title={name(c.module)}>{name(c.module)}</div><div className="font-mono text-[11px] text-fg-3">{c.module}</div></div>
            : <span className="font-mono text-[12px] text-fg-2">{c.module}</span>}
        </td>
      )}
      {show('submodule') && <td className="py-2.5 pr-3 text-fg-2"><span className="line-clamp-1">{c.submodule ?? '–'}</span></td>}
      {show('role') && <td className="py-2.5 pr-3 text-fg-2"><span className="line-clamp-1">{c.role ?? '–'}</span></td>}
      {show('platform') && <td className="py-2.5"><Badge tone={PLATFORM_TONE[platformOf(c)]}>{CASE_PLATFORM_LABEL[platformOf(c)]}</Badge></td>}
      {show('phase') && <td className="py-2.5 pr-2 whitespace-nowrap text-fg-2" title={c.release && c.release !== c.phase ? `Released in ${c.release}` : undefined}>{c.phase ?? '–'}</td>}
      {show('sowRef') && <td className="py-2.5 pr-3 text-fg-2"><span className="line-clamp-1" title={c.sowRef}>{c.sowRef ?? '–'}</span></td>}
      {show('basis') && <td className="py-2.5 pr-2">{c.basis ? <span title={CASE_BASES.find((b) => b.value === c.basis)?.hint}><Badge tone={BASIS_TONE[c.basis]}>{BASIS_SHORT[c.basis]}</Badge></span> : <span className="text-fg-3">–</span>}</td>}
      {show('type') && <td className="py-2.5 text-fg-2">{c.type}</td>}
      {show('priority') && <td className="py-2.5"><Badge tone={PRIORITY_TONE[c.priority]}>{c.priority}</Badge></td>}
      {show('status') && <td className="py-2.5"><Badge tone={TC_STATUS_TONE[c.status]} dot className="capitalize">{c.status}</Badge></td>}
      {show('updated') && <td className="py-2.5 pr-6 text-fg-3">{timeAgo(c.updatedAt)}</td>}
    </tr>
  )] as const)), [list, columns, marks, platforms, project.modules, mode, hasData]); // eslint-disable-line react-hooks/exhaustive-deps
  const colCount = 1 + COLUMNS.filter((c) => show(c.key)).length;

  const header = (
    <thead className="sticky top-0 z-10 bg-surface-1 text-left text-[11.5px] text-fg-3">
      <tr className="border-b border-line">
        {show('code') && <SortHeader label="Code" k="code" sort={sort} onSort={setSort} className={cx('w-[150px]', mode === 'modules' ? 'pl-10' : 'pl-6')} />}
        <SortHeader label="Title" k="title" sort={sort} onSort={setSort} className={show('code') ? 'pl-2' : mode === 'modules' ? 'pl-10' : 'pl-6'} />
        {show('module') && (
          <SortHeader label="Module" k="module" sort={sort} onSort={setSort} className="w-[200px]"
            extra={(
              <Popover label="Filter by module" active={!!module} button={<Filter size={12} />}>
                {(close) => <ModuleMenu modules={modules} counts={moduleCounts} name={name} value={module} onPick={(m) => { setModule(m); close(); }} onManage={() => { close(); setModulesOpen(true); }} />}
              </Popover>
            )} />
        )}
        {show('submodule') && <th className="w-[150px] py-2 font-medium">Submodule</th>}
        {show('role') && <th className="w-[130px] py-2 font-medium">Role</th>}
        {show('platform') && <th className="w-[100px] py-2 font-medium">Platform</th>}
        {show('phase') && <th className="w-[80px] py-2 font-medium">Phase</th>}
        {show('sowRef') && <th className="w-[110px] py-2 font-medium">SOW ref</th>}
        {show('basis') && <th className="w-[140px] py-2 font-medium">Requirement</th>}
        {show('type') && <SortHeader label="Type" k="type" sort={sort} onSort={setSort} className="w-[110px]" />}
        {show('priority') && <SortHeader label="Priority" k="priority" sort={sort} onSort={setSort} className="w-[90px]" />}
        {show('status') && <SortHeader label="Status" k="status" sort={sort} onSort={setSort} className="w-[90px]" />}
        {show('updated') && <SortHeader label="Updated" k="updated" sort={sort} onSort={setSort} className="w-[90px] pr-6" />}
      </tr>
    </thead>
  );

  return (
    <div className="flex h-full flex-col">
      <PageHeader icon={<ListChecks size={17} />} title="Test cases" subtitle={`${everything.length} cases · written to manual-QA standard, executable by anyone`}
        actions={<>
          {/* Fetched with the token in a header and saved from a local blob: a link to the API would navigate the window, which the app blocks. */}
          <Button icon={<Download size={14} />} disabled={!everything.length || exporting} loading={exporting} onClick={() => void exportCsv()}>Export CSV</Button>
          <Button icon={<Grid3x3 size={14} />} disabled={!all.length} onClick={() => setCoverageOpen(true)}>Coverage</Button>
          <Button icon={<RefreshCw size={14} />} disabled={!everything.length || !!regen || !!generation} onClick={() => setRegenOpen(true)}
            title={regen ? 'A regeneration is in progress or waiting for your review' : 'Delete the test cases and write a new set from the current documents and app'}>Regenerate</Button>
          {scopeDocs.length > 0 && (
            <Button variant="primary" icon={<Sparkles size={14} />} disabled={!!generation || !!regen} onClick={() => setGenerateOpen(true)}
              title={generation ? 'Test cases are being generated' : regen ? 'Finish the regeneration first' : `Write test cases from ${scopeDocs.map((d) => d.name).join(', ')}`}>
              Generate test cases
            </Button>
          )}
          <Button variant={scopeDocs.length ? 'secondary' : 'primary'} icon={<Plus size={14} />} onClick={() => setOpen('new')}>Add case</Button>
        </>} />
      {generation && <GenerationBanner project={project} view={generation} />}
      {regen && <RegenerationBanner project={project} view={regen} onReview={() => setReviewOpen(true)} />}
      <WaitingForAnswer project={project} session={generation?.session ?? regen?.session ?? null}
        work={generation ? 'Writing test cases' : 'Regenerating test cases'} />
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-6 py-2.5">
        {split && everything.length > 0 && (
          <Tabs<PlatformTab> value={tab} onChange={setTab} className="mr-1 rounded-lg border border-line p-0.5" items={[
            { value: 'all', label: 'All', count: everything.length },
            { value: 'app', label: 'Mobile', icon: <Smartphone size={13} />, count: tabCount('app') },
            { value: 'web', label: 'Web', icon: <Globe size={13} />, count: tabCount('web') },
          ]} />
        )}
        <div className="relative w-56 shrink-0">
          <Search size={13} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-fg-3" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search code, title, module, steps…" className="h-7 pl-8 text-[12px]" />
        </div>
        <FilterSelect label="Module" value={module} onChange={setModule} width="w-48">
          <option value="">All modules</option>
          {modules.map((m) => <option key={m} value={m}>{name(m) ? `${name(m)} (${m})` : m}</option>)}
        </FilterSelect>
        {phases.length > 0 && (
          <FilterSelect label="Phase" value={phase} onChange={setPhase} width="w-28">
            <option value="">Any phase</option>{phases.map((p) => <option key={p}>{p}</option>)}
          </FilterSelect>
        )}
        <FilterSelect label="Priority" value={priority} onChange={(v) => setPriority(v as Priority | '')} width="w-32">
          <option value="">Any priority</option>{PRIORITIES.map((p) => <option key={p}>{p}</option>)}
        </FilterSelect>
        <FilterSelect label="Type" value={type} onChange={(v) => setType(v as TestCaseType | '')} width="w-36">
          <option value="">Any type</option>{TYPES.map((t) => <option key={t}>{t}</option>)}
        </FilterSelect>
        {hasBasis && (
          <FilterSelect label="Requirement" value={basis} onChange={(v) => setBasis(v as CaseBasis | '')} width="w-44">
            <option value="">Any requirement</option>{CASE_BASES.map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}
          </FilterSelect>
        )}
        <div className="flex items-center gap-1">
          {counts.map(([s, n]) => (
            <button key={s} type="button" onClick={() => setStatus(status === s ? '' : s)}
              className={cx('rounded-md px-2 py-1 text-[12px] capitalize transition-colors', status === s ? 'bg-surface-3 text-fg' : 'text-fg-3 hover:text-fg-2')}>
              {s} <span className="text-fg-3">{n}</span>
            </button>
          ))}
        </div>
        {filtered && <Button size="sm" variant="ghost" icon={<X size={13} />} onClick={clearFilters}>Clear</Button>}
        <div className="flex-1" />
        <span className="text-[12px] text-fg-3">{list.length === all.length ? `${all.length} cases` : `${list.length} of ${all.length}`}{mode === 'modules' && groups.length > 0 ? ` · ${groups.length} module${groups.length === 1 ? '' : 's'}` : ''}</span>
        <div className="inline-flex rounded-md border border-line p-0.5" role="group" aria-label="Show cases as">
          {([['modules', 'By module', <ListTree key="m" size={13} />], ['list', 'List', <LayoutList key="l" size={13} />]] as const).map(([v, label, icon]) => (
            <button key={v} type="button" aria-pressed={mode === v} onClick={() => setMode(v)} title={v === 'modules' ? 'One section per module: click a module to see its cases' : 'Every case in one list'}
              className={cx('inline-flex h-6 items-center gap-1 rounded px-2 text-[12px]', mode === v ? 'bg-surface-3 text-fg' : 'text-fg-3 hover:text-fg-2')}>{icon}{label}</button>
          ))}
        </div>
        {mode === 'modules' && groups.length > 1 && (
          <Button size="sm" variant="ghost" icon={allOpen ? <ChevronsDownUp size={13} /> : <ChevronsUpDown size={13} />}
            onClick={() => setOpened(allOpen ? new Set() : new Set(groups.map((g) => g.module)))}>{allOpen ? 'Collapse all' : 'Expand all'}</Button>
        )}
        <Popover label="Columns" align="right" button={<span className="inline-flex h-7 items-center gap-1.5 rounded-md border border-line px-2.5 text-[12px] text-fg-2"><Columns3 size={13} />Columns</span>}>
          {() => (
            <div className="p-1">
              <div className="px-2 pt-1 pb-1.5 text-[11.5px] text-fg-3">Show columns</div>
              <label className="flex items-center gap-2 rounded-md px-2 py-1.5 text-fg-3"><input type="checkbox" checked disabled />Title</label>
              {COLUMNS.map((c) => (
                <label key={c.key} className="flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 hover:bg-surface-3">
                  <input type="checkbox" checked={columns.includes(c.key)} onChange={() => toggleColumn(c.key)} />{c.label}
                </label>
              ))}
              <button type="button" onClick={() => setModulesOpen(true)} className="mt-1 flex w-full items-center gap-2 rounded-md border-t border-line px-2 pt-2 pb-1.5 text-left text-fg-2 hover:text-fg">
                <Tags size={12} />Name modules and set Mobile or Web
              </button>
            </div>
          )}
        </Popover>
      </div>
      {split && guessed > 0 && (
        <div className="flex items-center gap-2 border-b border-line bg-warning/5 px-6 py-1.5 text-[12px] text-fg-2">
          <span>{guessed} module{guessed === 1 ? '' : 's'} sorted into Mobile or Web by a guess.</span>
          <Button size="sm" variant="ghost" icon={<Tags size={13} />} onClick={() => setModulesOpen(true)}>Review modules</Button>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-auto">
        {cases.loading && !cases.data && <div className="space-y-2 p-6">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-10" />)}</div>}
        {cases.data && everything.length === 0 && (
          <EmptyState icon={<ListChecks size={20} />} title="No test cases yet"
            body={scopeDocs.length
              ? `Generate them from ${scopeDocs.map((d) => d.name).join(', ')}: the agent writes detailed cases for every module.`
              : 'Upload your scope of work (SOW, PRD or spec) in Projects to generate them, or add one by hand.'}
            action={scopeDocs.length
              ? <Button variant="primary" icon={<Sparkles size={14} />} disabled={!!generation} onClick={() => setGenerateOpen(true)}>Generate test cases</Button>
              : <Button variant="primary" icon={<Plus size={14} />} onClick={() => setOpen('new')}>Add case</Button>} />
        )}
        {everything.length > 0 && all.length === 0 && (
          <EmptyState icon={tab === 'web' ? <Globe size={20} /> : <Smartphone size={20} />} title={`No ${tab === 'web' ? 'web' : 'mobile'} test cases yet`}
            body={scopeDocs.length ? `Generate them from ${scopeDocs.map((d) => d.name).join(', ')}, or mark existing modules as ${tab === 'web' ? 'Web' : 'Mobile'} in Modules.` : `Mark existing modules as ${tab === 'web' ? 'Web' : 'Mobile'} in Modules, or add a case by hand.`}
            action={scopeDocs.length
              ? <Button variant="primary" icon={<Sparkles size={14} />} disabled={!!generation || !!regen} onClick={() => setGenerateOpen(true)}>Generate {tab === 'web' ? 'web' : 'mobile'} test cases</Button>
              : <Button icon={<Tags size={14} />} onClick={() => setModulesOpen(true)}>Modules</Button>} />
        )}
        {all.length > 0 && list.length === 0 && (
          <EmptyState icon={<Search size={20} />} title="No cases match these filters" action={<Button onClick={clearFilters}>Clear filters</Button>} />
        )}
        {list.length > 0 && mode === 'list' && (
          <table className="w-full border-collapse text-[12.5px]">
            {header}
            <tbody>{list.map((c) => rows.get(c.id))}</tbody>
          </table>
        )}
        {list.length > 0 && mode === 'modules' && (
          <table className="w-full border-collapse text-[12.5px]">
            {header}
            {groups.map((g) => {
              const isOpen = opened.has(g.module);
              const total = moduleCounts.get(g.module) ?? g.cases.length;
              const done = STATUSES.map((s) => [s, g.cases.filter((c) => c.status === s).length] as const).filter(([s, n]) => n > 0 && STATUS_DOT[s]);
              const gPhases = [...new Set(g.cases.map((c) => c.phase).filter((p): p is string => !!p))].sort(byPhase);
              const gPlatforms = [...new Set(g.cases.map(platformOf))];
              const named = g.subs.some((s) => s.name);
              return (
                <tbody key={g.module}>
                  <tr className="border-b border-line bg-surface-1/60 hover:bg-surface-2" onClick={() => toggleModule(g.module)}>
                    <td colSpan={colCount} className="px-4 py-2">
                      <div className="flex items-center gap-2.5">
                        <button type="button" aria-expanded={isOpen} aria-label={`${name(g.module) ?? g.module}, ${total} case${total === 1 ? '' : 's'}`}
                          onClick={(e) => { e.stopPropagation(); toggleModule(g.module); }} className="rounded p-0.5 text-fg-3 hover:text-fg">
                          <ChevronRight size={15} className={cx('transition-transform duration-150', isOpen && 'rotate-90')} />
                        </button>
                        <span className="font-medium text-fg">{name(g.module) ?? g.module}</span>
                        {name(g.module) && <span className="font-mono text-[11px] text-fg-3">{g.module}</span>}
                        {split && gPlatforms.map((p) => <Badge key={p} tone={PLATFORM_TONE[p]}>{CASE_PLATFORM_LABEL[p]}</Badge>)}
                        {gPhases.map((p) => <Badge key={p}>{p}</Badge>)}
                        <div className="flex-1" />
                        {done.map(([s, n]) => (
                          <span key={s} className="inline-flex items-center gap-1 text-[11.5px] text-fg-3 capitalize" title={`${n} ${s}`}><span className={cx('size-1.5 rounded-full', STATUS_DOT[s])} />{n} {s}</span>
                        ))}
                        <span className="text-[12px] text-fg-2">{g.cases.length === total ? `${total} case${total === 1 ? '' : 's'}` : `${g.cases.length} of ${total}`}</span>
                      </div>
                    </td>
                  </tr>
                  {isOpen && g.subs.map((s) => (
                    <Fragment key={s.name || '—'}>
                      {named && (
                        <tr className="border-b border-line">
                          <td colSpan={colCount} className="bg-surface-1/30 py-1.5 pl-10 text-[11.5px] font-medium text-fg-3">{s.name || 'Other'} <span className="font-normal">· {s.cases.length}</span></td>
                        </tr>
                      )}
                      {s.cases.map((c) => rows.get(c.id))}
                    </Fragment>
                  ))}
                </tbody>
              );
            })}
          </table>
        )}
      </div>
      {/* Watch the cases come in and instruct the agent without leaving this page. */}
      <AgentConsole project={project} prefer={generation?.session.id ?? regen?.session.id} />

      <Dialog open={coverageOpen} onClose={() => setCoverageOpen(false)} width={1100} title={split && tab !== 'all' ? `Coverage by module · ${tab === 'app' ? 'Mobile' : 'Web'}` : 'Coverage by module'}
        description="Test cases per module and category. Empty cells are categories with no case yet: a gap to fill, or one that does not apply. Click a number to see those cases.">
        <CoverageMatrix cases={all} name={name} onPick={(m, t) => { setModule(m); setType(t ?? ''); setStatus(''); setPriority(''); setBasis(''); setPhase(''); setQ(''); setCoverageOpen(false); }} />
      </Dialog>
      <ModulesDialog project={project} cases={everything} platforms={platforms} open={modulesOpen} onClose={() => setModulesOpen(false)} />
      <GenerateDialog project={project} docs={scopeDocs} existing={everything.length} open={generateOpen} onClose={() => setGenerateOpen(false)} platform={split && tab !== 'all' ? tab : undefined} />
      <RegenerateDialog project={project} cases={everything} open={regenOpen} onClose={() => setRegenOpen(false)} />
      {regen && regen.regeneration.state === 'review' && <RegenerationReview key={regen.regeneration.id} project={project} view={regen} open={reviewOpen} onClose={() => setReviewOpen(false)} />}
      <Dialog open={!!open} onClose={() => setOpen(null)} width={760} title={open === 'new' ? 'New test case' : open ? `${open.code} · ${open.title}` : ''}>
        {open && <TestCaseForm project={project} tc={open === 'new' ? undefined : open} modulePlatform={open !== 'new' ? platforms.get(open.module)?.platform : undefined} onDone={() => setOpen(null)} />}
      </Dialog>
    </div>
  );
}

/** The Module column's filter: every module of the tab with its name and case count. */
function ModuleMenu({ modules, counts, name, value, onPick, onManage }: {
  modules: string[]; counts: Map<string, number>; name: (m: string) => string | undefined; value: string; onPick: (m: string) => void; onManage?: () => void;
}) {
  const [f, setF] = useState('');
  const shown = modules.filter((m) => `${m} ${name(m) ?? ''}`.toLowerCase().includes(f.toLowerCase()));
  const item = (m: string, label: ReactNode, n?: number) => (
    <button key={m || 'all'} type="button" role="menuitemradio" aria-checked={value === m} onClick={() => onPick(m)}
      className={cx('flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-surface-3', value === m && 'bg-surface-3')}>
      <span className="w-3 shrink-0">{value === m && <Check size={12} />}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {n !== undefined && <span className="text-[11px] text-fg-3">{n}</span>}
    </button>
  );
  return (
    <div className="w-[280px]">
      <Input autoFocus value={f} onChange={(e) => setF(e.target.value)} placeholder="Find a module…" className="mb-1 h-7 text-[12px]" aria-label="Find a module" />
      <div className="max-h-72 overflow-y-auto">
        {!f && item('', 'All modules')}
        {shown.map((m) => item(m, name(m) ? <>{name(m)} <span className="font-mono text-[11px] text-fg-3">{m}</span></> : <span className="font-mono">{m}</span>, counts.get(m)))}
        {!shown.length && <div className="px-2 py-1.5 text-fg-3">No module matches</div>}
      </div>
      {onManage && (
        <button type="button" onClick={onManage} className="mt-1 flex w-full items-center gap-2 rounded-md border-t border-line px-2 pt-2 pb-1.5 text-left text-fg-2 hover:text-fg">
          <Tags size={12} />Name modules and set App or Web
        </button>
      )}
    </div>
  );
}

/** Give modules a readable name and say whether they test the mobile app, the web or both. Any project can have both. */
function ModulesDialog({ project, cases, platforms, open, onClose }: {
  project: Project; cases: TestCase[]; platforms: Map<string, { platform: CasePlatform; guessed: boolean }>; open: boolean; onClose: () => void;
}) {
  const rows = useMemo(() => [...new Set(cases.map((c) => c.module))].sort().map((m) => ({ code: m, count: cases.filter((c) => c.module === m).length })), [cases]);
  const initial = useMemo(() => Object.fromEntries(rows.map((r) => [r.code, { name: project.modules?.[r.code]?.name ?? '', platform: platforms.get(r.code)?.platform ?? 'app' }])) as Record<string, { name: string; platform: CasePlatform }>,
    [rows, project.modules, platforms]);
  const [draft, setDraft] = useState(initial);
  useEffect(() => { if (open) setDraft(initial); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps -- reset only when the dialog opens
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const changed = rows.filter((r) => {
    const d = draft[r.code];
    // A guess counts as a change (saving confirms it); otherwise compare with what the module has now.
    const p = platforms.get(r.code);
    return d && (d.name.trim() !== (project.modules?.[r.code]?.name ?? '') || p?.guessed || d.platform !== (project.modules?.[r.code]?.platform ?? p?.platform));
  });
  const save = async (): Promise<void> => {
    setBusy(true); setError(null);
    try {
      // Saving confirms the platforms too, guesses included, so the tabs stop depending on the guess.
      const modules = Object.fromEntries(changed.map((r) => [r.code, { name: draft[r.code]!.name.trim(), platform: draft[r.code]!.platform }]));
      await put(`/projects/${project.id}/modules`, { modules });
      invalidate(keys.project(project.id)); invalidate(keys.projects);
      toast('success', 'Modules saved');
      onClose();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const tooLong = rows.some((r) => (draft[r.code]?.name.length ?? 0) > 80);
  return (
    <Dialog open={open} onClose={onClose} width={720} title="Modules"
      description='Name each module and choose where its cases run. Mobile cases show on the Mobile tab, Web cases on the Web tab, Mobile + web on both. Platforms marked "guessed" were read from the wording of the cases: check them.'>
      <div className="max-h-[60vh] overflow-auto">
        <table className="w-full border-collapse text-[12.5px]">
          <thead className="sticky top-0 bg-surface-1 text-left text-[11.5px] text-fg-3">
            <tr className="border-b border-line">
              <th className="py-2 pr-3 font-medium">Code</th>
              <th className="py-2 pr-3 font-medium">Name</th>
              <th className="w-[150px] py-2 pr-3 font-medium">Platform</th>
              <th className="w-[60px] py-2 text-right font-medium">Cases</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const d = draft[r.code] ?? { name: '', platform: 'app' as CasePlatform };
              const set = (patch: Partial<typeof d>) => setDraft((x) => ({ ...x, [r.code]: { ...d, ...patch } }));
              return (
                <tr key={r.code} className="border-b border-line">
                  <td className="py-1.5 pr-3 font-mono text-fg-2">{r.code}</td>
                  <td className="py-1.5 pr-3"><Input value={d.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Farmer app – Login" aria-label={`Name of ${r.code}`} className="h-7 text-[12px]" /></td>
                  <td className="py-1.5 pr-3">
                    <div className="flex items-center gap-1.5">
                      <Select value={d.platform} onChange={(e) => set({ platform: e.target.value as CasePlatform })} aria-label={`Platform of ${r.code}`} className="h-7 text-[12px]">
                        {CASE_PLATFORMS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
                      </Select>
                      {platforms.get(r.code)?.guessed && <span className="text-[11px] text-warning">guessed</span>}
                    </div>
                  </td>
                  <td className="py-1.5 text-right text-fg-3">{r.count}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <ErrorNote error={error} className="mt-3" />
      <div className="flex items-center justify-end gap-2 pt-4">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" loading={busy} disabled={!changed.length || tooLong} onClick={() => void save()}>Save{changed.length ? ` ${changed.length} module${changed.length === 1 ? '' : 's'}` : ''}</Button>
      </div>
    </Dialog>
  );
}

/** Modules × categories. Empty cells are the gaps; a number filters the list to those cases. */
function CoverageMatrix({ cases, name, onPick }: { cases: TestCase[]; name: (m: string) => string | undefined; onPick: (module: string, type?: TestCaseType) => void }) {
  const rows = useMemo(() => testCaseCoverage(cases), [cases]);
  const totals = TYPES.map((t) => rows.reduce((n, r) => n + (r.byType[t] ?? 0), 0));
  return (
    <div className="max-h-[65vh] overflow-auto">
      <table className="w-full border-collapse text-[12px]">
        <thead className="sticky top-0 bg-surface-1 text-fg-3">
          <tr className="border-b border-line">
            <th className="py-2 pr-3 text-left font-medium">Module</th>
            {TYPES.map((t) => <th key={t} className="px-1 py-2 text-center font-medium whitespace-nowrap">{t}</th>)}
            <th className="py-2 pl-2 text-right font-medium">Total</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.module} className="border-b border-line">
              <td className="py-1.5 pr-3 text-fg-2"><button type="button" className="font-mono hover:underline" onClick={() => onPick(r.module)}>{r.module}</button>{name(r.module) && <div className="line-clamp-1 text-[11px] text-fg-3">{name(r.module)}</div>}</td>
              {TYPES.map((t) => {
                const n = r.byType[t] ?? 0;
                return (
                  <td key={t} className={cx('px-1 py-1.5 text-center', n === 0 && 'bg-warning/10 text-fg-3')}>
                    {n ? <button type="button" className="hover:underline" aria-label={`${r.module} ${t}: ${n}`} onClick={() => onPick(r.module, t)}>{n}</button> : '–'}
                  </td>
                );
              })}
              <td className="py-1.5 pl-2 text-right font-medium">{r.total}</td>
            </tr>
          ))}
          <tr className="font-medium">
            <td className="py-2 pr-3">All modules</td>
            {totals.map((n, i) => <td key={TYPES[i]} className="px-1 py-2 text-center">{n || '–'}</td>)}
            <td className="py-2 pl-2 text-right">{cases.length}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function TestCaseForm({ project, tc, modulePlatform, onDone }: { project: Project; tc?: TestCase; modulePlatform?: CasePlatform; onDone: () => void }) {
  const [d, setD] = useState(() => ({
    title: tc?.title ?? '', module: tc?.module ?? project.module, type: tc?.type ?? 'Functional', priority: tc?.priority ?? 'Medium',
    preconditions: tc?.preconditions ?? '', testData: tc?.testData ?? '', steps: tc?.steps.length ? tc.steps : [''], expected: tc?.expected ?? '',
    status: tc?.status ?? 'pending', actual: tc?.actual ?? '',
    submodule: tc?.submodule ?? '', role: tc?.role ?? '', platform: (tc?.platform ?? '') as CasePlatform | '', phase: tc?.phase ?? '', release: tc?.release ?? '',
    sowRef: tc?.sowRef ?? '', basis: (tc?.basis ?? '') as CaseBasis | '', notes: tc?.notes ?? '',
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
    submodule: rules.max(d.submodule, 80, 'Submodule'),
    role: rules.max(d.role, 60, 'Role'),
    phase: rules.max(d.phase, 40, 'Phase'),
    release: rules.max(d.release, 40, 'Release'),
    sowRef: rules.max(d.sowRef, 120, 'SOW reference'),
    notes: first(d.basis === 'clarification' && !d.notes.trim() && 'Write the question to ask the PM/BA', rules.max(d.notes, LIMITS.longText, 'Comments')),
  });

  const save = async () => {
    if (!v.check()) return;
    setBusy(true); setError(null);
    try {
      const steps = d.steps.map((s) => s.trim()).filter(Boolean);
      if (tc) {
        // Empty text clears a field; null platform / requirement goes back to none (the module's platform).
        await put(`/projects/${project.id}/testcases/${tc.id}`, { ...d, steps, actual: d.actual || undefined, platform: d.platform || null, basis: d.basis || null });
      } else {
        const { platform, basis, ...rest } = d;
        const body = Object.fromEntries(Object.entries({ ...rest, steps, actual: d.actual || undefined }).filter(([, x]) => x !== '' && x !== undefined));
        await post(`/projects/${project.id}/testcases`, { cases: [{ ...body, ...(platform ? { platform } : {}), ...(basis ? { basis } : {}) }] });
      }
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
      <div className="grid grid-cols-4 gap-3">
        <Field label="Submodule" error={v.err('submodule')}><Input value={d.submodule} onChange={(e) => set('submodule', e.target.value)} placeholder="Email registration" /></Field>
        <Field label="Role" error={v.err('role')}><Input value={d.role} onChange={(e) => set('role', e.target.value)} placeholder="Course Creator" /></Field>
        <Field label="Platform">
          <Select value={d.platform} onChange={(e) => set('platform', e.target.value as CasePlatform | '')} aria-label="Platform">
            <option value="">{modulePlatform ? `Module's (${CASE_PLATFORM_LABEL[modulePlatform]})` : "Module's"}</option>
            {CASE_PLATFORMS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
          </Select>
        </Field>
        <Field label="Requirement" hint={CASE_BASES.find((b) => b.value === d.basis)?.hint}>
          <Select value={d.basis} onChange={(e) => set('basis', e.target.value as CaseBasis | '')} aria-label="Requirement">
            <option value="">Not set</option>
            {CASE_BASES.map((b) => <option key={b.value} value={b.value}>{CASE_BASIS_LABEL[b.value]}</option>)}
          </Select>
        </Field>
      </div>
      <div className="grid grid-cols-4 gap-3">
        <Field label="Phase" error={v.err('phase')}><Input value={d.phase} onChange={(e) => set('phase', e.target.value)} placeholder="Phase 1" /></Field>
        <Field label="Release" error={v.err('release')}><Input value={d.release} onChange={(e) => set('release', e.target.value)} placeholder="Phase 3+4" /></Field>
        <div className="col-span-2"><Field label="SOW reference" error={v.err('sowRef')}><Input value={d.sowRef} onChange={(e) => set('sowRef', e.target.value)} placeholder="§4.2.1 Step 2" /></Field></div>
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
      <Field label="Comments" required={d.basis === 'clarification'} error={v.err('notes')} hint={d.basis === 'clarification' ? 'The question for the PM/BA: the case can pass or fail only once it is answered.' : 'Constraints, evidence or anything a tester should know.'}>
        <Textarea rows={2} value={d.notes} onChange={(e) => set('notes', e.target.value)} placeholder={d.basis === 'clarification' ? 'What is the approved time for a payment to show on both surfaces?' : ''} />
      </Field>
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
