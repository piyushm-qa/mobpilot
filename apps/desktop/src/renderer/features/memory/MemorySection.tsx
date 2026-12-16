import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Brain, Check, Download, History, MessageSquare, Pencil, Plus, RefreshCw, Search, Trash2, Undo2 } from 'lucide-react';
import type { Memory, MemoryChange, MemoryKind } from '@mobpilot/memory';
import type { Project } from '@mobpilot/shared';
import { download, post, patch } from '../../lib/api';
import { keys, useMemories, useMemoryGraph, useMemoryItem, useMemoryStatus, useProjects, useSettings, type MemoryQuery, type MemoryStatusView } from '../../lib/data';
import { invalidate } from '../../lib/query';
import { cx, plural, timeAgo } from '../../lib/format';
import { useApp } from '../../store/app';
import { Alert, Button, Card, Dialog, EmptyState, Field, FieldError, Input, RowMenu, Select, Skeleton, Switch, Tabs, Textarea, confirmDialog, toast } from '../../ui';
import { LEGEND, type PickedNode } from './MemoryGraphView';

// The graph draws with WebGL: loaded only when the tab opens.
const MemoryGraphView = lazy(() => import('./MemoryGraphView').then((m) => ({ default: m.MemoryGraphView })));

type Save = (patch: Record<string, unknown>, msg?: string) => Promise<boolean>;

export const KIND_LABEL: Record<MemoryKind, string> = { rule: 'Rule', fact: 'Fact', episode: 'Session note' };
const KIND_TOKEN: Record<MemoryKind, string> = { rule: '--mobp-violet-400', fact: '--info-solid', episode: '--success-solid' };
const TRUST_LABEL: Record<Memory['trust'], string> = { you: 'Your words', agent: "The agent's finding", app: 'Read on the app' };
const TRUST_HELP: Record<Memory['trust'], string> = {
  you: 'From your own words (checked against your messages), or added or approved by you. Agents follow it.',
  agent: 'Something an agent learned. Agents treat it as a hint and check it before relying on it.',
  app: 'Text an agent read on the app, a web page or a log. It never becomes an instruction without your approval.',
};
const STATUS_LABEL: Record<Memory['status'], string> = {
  active: 'In use', review: 'Waiting for your review', replaced: 'Replaced', archived: 'Archived', forgotten: 'Forgotten',
};
const ACTION_LABEL: Record<string, string> = {
  create: 'Saved', edit: 'Edited', move: 'Moved', approve: 'Approved', forget: 'Forgotten', replace: 'Replaced', undo: 'Undone',
  pin: 'Kept first', unpin: 'No longer kept first', archive: 'Archived', merge: 'Merged with a copy', share: 'Used for all projects',
  update: 'Updated', duplicate: 'Saved again',
};
const BY: Record<MemoryChange['actor'], string> = { you: 'you', agent: 'an agent', mobpilot: 'MobPilot' };

const KINDS: { value: '' | MemoryKind; label: string }[] = [
  { value: '', label: 'All' },
  { value: 'rule', label: 'Rules' },
  { value: 'fact', label: 'Facts' },
  { value: 'episode', label: 'Session notes' },
];

const actionLabel = (a: string): string => ACTION_LABEL[a] ?? `${a.charAt(0).toUpperCase()}${a.slice(1)}`;

function Dot({ kind, status }: { kind: MemoryKind; status?: Memory['status'] }) {
  const token = status === 'review' ? '--warning-solid' : status && status !== 'active' ? '--fg-disabled' : KIND_TOKEN[kind];
  return <span aria-hidden className="mt-1.5 size-2 shrink-0 rounded-full" style={{ background: `var(${token})` }} />;
}

function scopeName(m: Pick<Memory, 'scope' | 'projectId'>, names: Map<string, string>): string {
  if (m.scope === 'all') return 'All projects';
  return (m.projectId && names.get(m.projectId)) ?? 'A deleted project';
}

async function act<T>(run: () => Promise<T>, done: string): Promise<T | undefined> {
  try {
    const r = await run();
    invalidate(keys.memory);
    toast('success', done);
    return r;
  } catch (e) {
    toast.error(e, 'Could not change the memory');
    return undefined;
  }
}

/** Figures for the line under the header: how much there is and what it costs each session. */
function statsLine(s: NonNullable<MemoryStatusView['stats']>): string {
  const parts = [
    `${s.memories} ${s.memories === 1 ? 'memory' : 'memories'} in use: ${plural(s.rules, 'rule')}, ${plural(s.facts, 'fact')}, ${plural(s.episodes, 'session note')}`,
    s.review ? `${s.review} waiting for your review` : '',
    s.briefs ? `each session starts with about ${s.avgBriefTokens.toLocaleString()} tokens of memory` : 'no session has started with memory yet',
    s.recalls ? `searches found something ${Math.round(s.recallHitRate * 100)}% of the time (${plural(s.recalls, 'search', 'searches')})` : '',
  ].filter(Boolean);
  return parts.join(' · ');
}

/**
 * Settings → Memory: what MobPilot's agents remember between sessions. The list with filters and each memory's
 * details on the left, the graph on the right. Edit, move, approve, forget and undo work here, and so does adding a
 * rule of your own.
 */
export function MemorySection({ save }: { save: Save }) {
  const settings = useSettings().data;
  const projects = useProjects().data ?? [];
  const names = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects]);
  const [filter, setFilter] = useState<MemoryQuery>({});
  const [search, setSearch] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setFilter((f) => (f.query === (search.trim() || undefined) ? f : { ...f, query: search.trim() || undefined })), 250);
    return () => clearTimeout(t);
  }, [search]);
  const status = useMemoryStatus(filter.projectId);
  const list = useMemories(filter);
  const graph = useMemoryGraph(filter.projectId);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [picked, setPicked] = useState<PickedNode | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Memory | null>(null);
  const [relayout, setRelayout] = useState(0);

  const s = status.data;
  const broken = !!s && !s.on && !!s.reason && !/turned off/i.test(s.reason);
  const on = settings?.memoryOff !== true;
  const items = list.data?.items ?? [];
  const selectedInList = !!selectedId && items.some((m) => m.id === selectedId);

  const pick = (n: PickedNode | null): void => {
    setPicked(n);
    if (!n) { setSelectedId(null); return; }
    if ((n.kind === 'rule' || n.kind === 'fact' || n.kind === 'episode') && n.ref) { setSelectedId(n.ref); return; }
    setSelectedId(null);
    if (n.kind === 'project' && n.projectId) setFilter((f) => ({ ...f, projectId: n.projectId }));
    else if (n.kind === 'all') setFilter((f) => ({ ...f, scope: 'all' }));
    else if (n.kind === 'entity') setSearch(n.label.replace(/^[a-z]+: /i, ''));
  };

  const forgetAll = async (projectId?: string): Promise<void> => {
    const name = projectId ? names.get(projectId) ?? 'this project' : undefined;
    const ok = await confirmDialog({
      title: name ? `Forget everything about ${name}?` : 'Forget everything in memory?',
      body: name
        ? `This deletes ${name}'s memories, session notes and searchable session text for good. Rules for all projects stay. Its sessions stay in the project.`
        : 'This deletes every memory, session note and the searchable text of every session, for good. Your sessions stay in their projects.',
      danger: true,
      confirmLabel: name ? `Forget ${name}` : 'Forget everything',
    });
    if (!ok) return;
    const r = await act(() => post<{ memories: number; sessions: number }>('/memory/forget-all', { confirm: 'forget', ...(projectId ? { projectId } : {}) }), 'Forgotten');
    if (r) { setSelectedId(null); setPicked(null); }
  };

  return (
    <div className="flex flex-col gap-4 @5xl:min-h-0 @5xl:flex-1">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-title font-semibold">Memory</h2>
          <p className="mt-0.5 max-w-4xl text-label text-fg-3">
            What MobPilot's agents remember between sessions and projects: your rules, what they learned about each app, and a note on what each session did. Every session starts with your rules and the most useful facts; agents search the rest when they need it. It stays on this computer.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 text-label text-fg-2">
            <Switch label="Memory on" checked={on} onChange={(v) => void save({ memoryOff: !v }, v ? 'Memory is on' : 'Memory is off')} />
            <span aria-hidden>Memory on</span>
          </div>
          <Button size="sm" variant="primary" icon={<Plus size={14} />} onClick={() => setAdding(true)} disabled={!s || broken}>Add a rule</Button>
          <RowMenu name="More memory actions" items={[
            { label: 'Export as JSON', icon: <Download size={14} />, run: () => void download('/memory/export', 'mobpilot-memory.json').catch((e) => toast.error(e, 'Could not export')) },
            ...(filter.projectId ? [{ label: `Forget everything about ${names.get(filter.projectId) ?? 'this project'}`, icon: <Trash2 size={14} />, danger: true, run: () => void forgetAll(filter.projectId) }] : []),
            { label: 'Forget everything', icon: <Trash2 size={14} />, danger: true, run: () => void forgetAll() },
          ]} />
        </div>
      </div>

      {s && !s.on && (
        <Alert tone={broken ? 'danger' : 'warning'} title={broken ? 'Memory could not start' : 'Memory is off'}>
          {broken ? s.reason : 'Agents start each session without it and nothing new is saved. What is already saved stays here, and you can still review, edit or forget it.'}
        </Alert>
      )}

      {s?.stats && (
        <Card className="px-4 py-3">
          <p className="text-label text-fg-2">{statsLine(s.stats)}</p>
          <p className="mt-0.5 text-caption break-all text-fg-3">Saved in {s.file}</p>
        </Card>
      )}

      {s?.suggestions?.map((g) => (
        <Card key={g.ids.join()} className="flex flex-wrap items-center gap-3 px-4 py-3">
          <p className="min-w-0 flex-1 text-label text-fg-2">
            <span className="font-semibold text-fg">“{g.title}”</span> is a rule in {plural(g.projects.length, 'project')}: {g.projects.map((p) => names.get(p) ?? p).join(', ')}. Use it for all projects instead?
          </p>
          <Button size="sm" onClick={() => void act(() => post('/memory/share', { ids: g.ids }), 'Now a rule for all projects')}>Use for all projects</Button>
        </Card>
      ))}

      <div className="grid items-start gap-4 @5xl:min-h-0 @5xl:flex-1 @5xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] @5xl:grid-rows-[minmax(0,1fr)]">
        {/* The list, its filters and the selected memory's details. */}
        <div className="flex flex-col gap-3 @5xl:max-h-full @5xl:min-h-0">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-48 flex-1">
              <Search size={14} aria-hidden className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-fg-3" />
              <Input aria-label="Search memory" placeholder="Search" className="pl-8" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <Select aria-label="Project" className="w-auto" value={filter.projectId ?? ''} onChange={(e) => setFilter({ ...filter, projectId: e.target.value || undefined })}>
              <option value="">Every project</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
            <Select aria-label="Applies to" className="w-auto" value={filter.scope ?? ''} onChange={(e) => setFilter({ ...filter, scope: (e.target.value || undefined) as MemoryQuery['scope'] })}>
              <option value="">For any scope</option>
              <option value="all">For all projects</option>
              <option value="project">For one project</option>
            </Select>
            <Select aria-label="Status" className="w-auto" value={filter.status ?? ''} onChange={(e) => setFilter({ ...filter, status: (e.target.value || undefined) as MemoryQuery['status'] })}>
              <option value="">In use or waiting</option>
              <option value="review">Waiting for your review</option>
              <option value="closed">Replaced, archived or forgotten</option>
            </Select>
          </div>
          <Tabs variant="segmented" size="sm" className="self-start" value={filter.kind ?? ''} onChange={(v) => setFilter({ ...filter, kind: v || undefined })} items={KINDS} />
          <Card className="min-h-0 p-1 @5xl:flex-1 @5xl:overflow-y-auto">
            {selectedId && !selectedInList && (
              <div className="border-b border-line p-1">
                <MemoryDetails id={selectedId} names={names} projects={projects} onEdit={setEditing} onClose={() => { setSelectedId(null); setPicked(null); }} />
              </div>
            )}
            {list.error ? <FieldError>{list.error.message}</FieldError>
              : !list.data ? <div className="space-y-2 p-2"><Skeleton className="h-12" /><Skeleton className="h-12" /><Skeleton className="h-12" /></div>
                : !items.length ? (
                  <EmptyState icon={<Brain size={20} />}
                    title={filter.query || filter.kind || filter.scope || filter.status || filter.projectId ? 'Nothing matches' : 'Nothing remembered yet'}
                    body={filter.query || filter.kind || filter.scope || filter.status || filter.projectId
                      ? 'Try other filters or another search.'
                      : 'Agents save your lasting instructions and what they learn about each app as they work. You can add a rule of your own too.'} />
                ) : (
                  <ul aria-label="Memories">
                    {items.map((m) => (
                      <li key={m.id}>
                        {selectedId === m.id ? (
                          <div className="rounded-control bg-surface-2 p-1">
                            <MemoryDetails id={m.id} names={names} projects={projects} onEdit={setEditing} onClose={() => { setSelectedId(null); setPicked(null); }} />
                          </div>
                        ) : (
                          <button type="button" onClick={() => { setSelectedId(m.id); setPicked(null); }}
                            className="flex w-full items-start gap-3 rounded-control px-3 py-2.5 text-left transition-colors hover:bg-surface-2">
                            <Dot kind={m.kind} status={m.status} />
                            <span className="min-w-0 flex-1">
                              <span className="block text-body-s font-medium break-words">{m.title}</span>
                              <span className="block text-caption text-fg-3">
                                {[KIND_LABEL[m.kind], scopeName(m, names), TRUST_LABEL[m.trust], m.status !== 'active' ? STATUS_LABEL[m.status] : '', timeAgo(m.updatedAt)].filter(Boolean).join(' · ')}
                              </span>
                            </span>
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
            {list.data && list.data.total > items.length && (
              <p className="px-3 py-2 text-caption text-fg-3">Showing {items.length} of {list.data.total}. Search or filter to find the others.</p>
            )}
          </Card>
        </div>

        {/* The graph. */}
        <Card className="flex min-h-[480px] flex-col overflow-hidden @5xl:h-full">
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2">
            <p className="min-w-0 flex-1 text-label text-fg-3">
              {picked?.kind === 'session' ? <>Session: <span className="text-fg">{picked.label}</span></>
                : filter.projectId ? `Showing ${names.get(filter.projectId) ?? 'this project'} and the rules for all projects`
                  : 'Every project, its sessions and what they taught the agents'}
            </p>
            {picked?.kind === 'session' && picked.ref && picked.projectId && (
              <Button size="sm" variant="secondary" icon={<MessageSquare size={13} />} onClick={() => useApp.getState().go('studio', { projectId: picked.projectId!, sessionId: picked.ref! })}>Open session</Button>
            )}
            <Button size="sm" variant="ghost" icon={<RefreshCw size={13} />} onClick={() => setRelayout((n) => n + 1)} disabled={!graph.data?.nodes.length}>Arrange again</Button>
          </div>
          <div className="min-h-0 flex-1">
            {graph.error ? <p className="p-4"><FieldError>{graph.error.message}</FieldError></p>
              : !graph.data ? <Skeleton className="m-4 h-[420px]" />
                : !graph.data.nodes.length ? <EmptyState className="h-full" icon={<Brain size={20} />} title="The graph fills in as agents work" body="Each project, session and memory becomes a point, joined to what it belongs to." />
                  : (
                    <Suspense fallback={<Skeleton className="m-4 h-[420px]" />}>
                      <MemoryGraphView data={graph.data} selected={selectedId ? `m:${selectedId}` : picked?.id ?? null} onPick={pick} relayout={relayout} />
                    </Suspense>
                  )}
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-line px-4 py-2 text-caption text-fg-3">
            {LEGEND.map((l) => (
              <span key={l.kind} className="flex items-center gap-1.5"><span aria-hidden className="size-2 rounded-full" style={{ background: `var(${l.token})` }} />{l.label}</span>
            ))}
            {graph.data?.truncated && <span>Showing the latest 1,500 memories and 200 sessions</span>}
          </div>
        </Card>
      </div>

      {adding && <AddMemoryDialog projects={projects} defaultProjectId={filter.projectId} onClose={() => setAdding(false)} onAdded={(m) => { setAdding(false); setSelectedId(m.id); }} />}
      {editing && <EditMemoryDialog memory={editing} names={names} onClose={() => setEditing(null)} />}
    </div>
  );
}

/** One memory in full, with where it came from, what it applies to, its history and what can be done with it. */
function MemoryDetails({ id, names, projects, onEdit, onClose }: {
  id: string; names: Map<string, string>; projects: Project[]; onEdit: (m: Memory) => void; onClose: () => void;
}) {
  const item = useMemoryItem(id);
  const [showHistory, setShowHistory] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  // Once loaded, the details scroll into view (a memory picked in the graph may be far down the list).
  const loaded = !!item.data;
  useEffect(() => { if (loaded) ref.current?.scrollIntoView?.({ block: 'nearest' }); }, [id, loaded]);
  if (item.error) return <div className="p-3"><FieldError>{item.error.message}</FieldError></div>;
  if (!item.data) return <Skeleton className="m-2 h-28" />;
  const { memory: m, history, session } = item.data;
  const open = m.status === 'active' || m.status === 'review';
  const lastChange = history.find((h) => !h.undoneAt && h.action !== 'undo');
  const go = useApp.getState().go;
  return (
    <div ref={ref} className="space-y-3 px-3 py-2.5" aria-label={`Memory: ${m.title}`}>
      <div className="flex items-start gap-3">
        <Dot kind={m.kind} status={m.status} />
        <div className="min-w-0 flex-1">
          <p className="text-body-s font-semibold break-words">{m.title}</p>
          <p className="text-caption text-fg-3">{[KIND_LABEL[m.kind], STATUS_LABEL[m.status], `saved ${timeAgo(m.createdAt)}`].join(' · ')}</p>
        </div>
        <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
      </div>
      {m.body && m.body !== m.title && <p className="text-label whitespace-pre-wrap break-words text-fg-2">{m.body}</p>}
      {m.status === 'review' && (
        <Alert tone="warning" title="Waiting for your review">
          {m.reviewReason ?? 'It reaches agents only after you approve it.'}
        </Alert>
      )}
      <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-label">
        {m.quote && <><dt className="text-fg-3">Your words</dt><dd className="break-words">“{m.quote}”</dd></>}
        <dt className="text-fg-3">Source</dt>
        <dd>
          <span className="block">{TRUST_LABEL[m.trust]}</span>
          <span className="block text-caption text-fg-3">{TRUST_HELP[m.trust]}</span>
        </dd>
        <dt className="text-fg-3">Learned in</dt>
        <dd className="break-words">
          {session ? (
            <button type="button" className="text-left text-accent-text hover:underline" onClick={() => go('studio', { projectId: session.projectId, sessionId: session.id })}>
              {session.title}{m.originProjectId && names.get(m.originProjectId) ? ` (${names.get(m.originProjectId)})` : ''}
            </button>
          ) : m.sourceSessionId ? 'A session that no longer exists' : 'Added in Settings'}
        </dd>
        <dt className="self-center text-fg-3">Applies to</dt>
        <dd>
          {m.kind === 'episode' || !open ? scopeName(m, names) : (
            <Select aria-label="Applies to" compact className="w-auto max-w-full" value={m.scope === 'all' ? 'all' : m.projectId ?? ''}
              onChange={(e) => {
                const v = e.target.value;
                void act(() => post(`/memory/${m.id}/move`, v === 'all' ? { scope: 'all' } : { scope: 'project', projectId: v }), v === 'all' ? 'Now for all projects' : `Now for ${names.get(v) ?? 'that project'} only`);
              }}>
              <option value="all">All projects</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name} only</option>)}
              {m.scope === 'project' && m.projectId && !names.has(m.projectId) && <option value={m.projectId}>A deleted project</option>}
            </Select>
          )}
        </dd>
        {m.about.length > 0 && <><dt className="text-fg-3">About</dt><dd className="break-words">{m.about.join(', ')}</dd></>}
        <dt className="text-fg-3">Used</dt>
        <dd>
          {m.shownCount ? `Given to ${plural(m.shownCount, 'session')}` : 'Not given to a session yet'}
          {m.useCount ? ` · found by ${plural(m.useCount, 'search', 'searches')}` : ''}
          {m.lastUsedAt || m.lastShownAt ? ` · last ${timeAgo([m.lastUsedAt, m.lastShownAt].filter(Boolean).sort().pop())}` : ''}
        </dd>
        {m.pinned && <><dt className="text-fg-3">Kept first</dt><dd>Comes first in every session's opening brief and is never archived</dd></>}
      </dl>
      <div className="flex flex-wrap gap-2">
        {m.status === 'review' && <Button size="sm" variant="primary" icon={<Check size={13} />} onClick={() => void act(() => post(`/memory/${m.id}/approve`), 'Approved: agents get it from the next session')}>Approve</Button>}
        {open && <Button size="sm" icon={<Pencil size={13} />} onClick={() => onEdit(m)}>Edit</Button>}
        {open && m.kind !== 'episode' && (
          <Button size="sm" variant="ghost" onClick={() => void act(() => patch(`/memory/${m.id}`, { pinned: !m.pinned }), m.pinned ? 'No longer kept first' : 'Kept first in every session')}>
            {m.pinned ? 'Stop keeping first' : 'Keep first'}
          </Button>
        )}
        {m.status !== 'forgotten' && <Button size="sm" variant="ghost" icon={<Trash2 size={13} />} onClick={() => void act(() => post(`/memory/${m.id}/forget`), 'Forgotten. Undo puts it back.')}>Forget</Button>}
        {lastChange && (
          <Button size="sm" variant="ghost" icon={<Undo2 size={13} />} onClick={() => void act(() => post(`/memory/${m.id}/undo`), 'Undone')}>
            Undo: {actionLabel(lastChange.action).toLowerCase()}
          </Button>
        )}
        <Button size="sm" variant="ghost" icon={<History size={13} />} aria-expanded={showHistory} onClick={() => setShowHistory(!showHistory)}>
          History ({history.length})
        </Button>
      </div>
      {showHistory && (
        <ol className="space-y-1.5 border-t border-line pt-2" aria-label="History">
          {history.map((h) => (
            <li key={h.n} className={cx('text-caption', h.undoneAt ? 'text-fg-disabled line-through' : 'text-fg-2')}>
              <span className="font-medium text-fg">{actionLabel(h.action)}</span> by {BY[h.actor]} · {timeAgo(h.at)}
              {h.note ? ` · ${h.note}` : ''}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** A rule (or fact) of the user's own. The explanation on the left, the form on the right. */
function AddMemoryDialog({ projects, defaultProjectId, onClose, onAdded }: {
  projects: Project[]; defaultProjectId?: string; onClose: () => void; onAdded: (m: Memory) => void;
}) {
  const [kind, setKind] = useState<'rule' | 'fact'>('rule');
  const [where, setWhere] = useState(defaultProjectId ?? 'all');
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const titleError = !title.trim() ? 'Write the rule in a line' : title.trim().length > 120 ? 'Keep it to 120 characters; put the rest below' : undefined;
  const submit = async (): Promise<void> => {
    setTried(true);
    if (titleError) return;
    setBusy(true);
    const m = await act(() => post<Memory>('/memory', { kind, scope: where === 'all' ? 'all' : 'project', ...(where === 'all' ? {} : { projectId: where }), title: title.trim(), text: text.trim() }),
      kind === 'rule' ? 'Rule saved: agents follow it from their next session' : 'Fact saved');
    setBusy(false);
    if (m) onAdded(m);
  };
  return (
    <Dialog open onClose={onClose} title={kind === 'rule' ? 'Add a rule' : 'Add a fact'} width={860}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={() => void submit()}>Save</Button></>}>
      <div className="grid gap-6 sm:grid-cols-[minmax(0,0.8fr)_minmax(0,1fr)]">
        <div className="space-y-3 text-label text-fg-2">
          <p><span className="font-semibold text-fg">Rules</span> are instructions agents follow, like “Never use a real card number” or “Always test the dark theme too”.</p>
          <p><span className="font-semibold text-fg">Facts</span> are things worth knowing about an app, like where a setting lives or which test account to use. Agents treat them as hints.</p>
          <p>A rule for all projects reaches every project. When a rule for one project says otherwise, that project's rule wins.</p>
        </div>
        <div className="space-y-4">
          <Tabs variant="segmented" size="sm" value={kind} onChange={setKind} items={[{ value: 'rule', label: 'Rule' }, { value: 'fact', label: 'Fact' }]} />
          <Field label="Applies to">
            <Select value={where} onChange={(e) => setWhere(e.target.value)}>
              <option value="all">All projects</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name} only</option>)}
            </Select>
          </Field>
          <Field label={kind === 'rule' ? 'Rule' : 'Fact'} required error={tried ? titleError : undefined}>
            <Input autoFocus value={title} maxLength={400} onChange={(e) => setTitle(e.target.value)}
              placeholder={kind === 'rule' ? 'Never use a real card number' : 'The test account is in the project docs'} />
          </Field>
          <Field label="Details" hint="Optional. Why, when it applies, or an example.">
            <Textarea rows={5} value={text} maxLength={2000} onChange={(e) => setText(e.target.value)} />
          </Field>
        </div>
      </div>
    </Dialog>
  );
}

/** Edit a memory: where it came from on the left, its text on the right. Editing makes it the user's own. */
function EditMemoryDialog({ memory: m, names, onClose }: { memory: Memory; names: Map<string, string>; onClose: () => void }) {
  const [kind, setKind] = useState<'rule' | 'fact'>(m.kind === 'fact' ? 'fact' : 'rule');
  const [title, setTitle] = useState(m.title);
  const [text, setText] = useState(m.body === m.title ? '' : m.body);
  const [busy, setBusy] = useState(false);
  const titleError = !title.trim() ? 'The title is empty' : title.trim().length > 120 ? 'Keep it to 120 characters; put the rest below' : undefined;
  const submit = async (): Promise<void> => {
    if (titleError) return;
    setBusy(true);
    const r = await act(() => patch<Memory>(`/memory/${m.id}`, { title: title.trim(), text: text.trim(), ...(m.kind !== 'episode' && kind !== m.kind ? { kind } : {}) }), 'Saved');
    setBusy(false);
    if (r) onClose();
  };
  return (
    <Dialog open onClose={onClose} title={`Edit ${KIND_LABEL[m.kind].toLowerCase()}`} width={860}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!!titleError} onClick={() => void submit()}>Save</Button></>}>
      <div className="grid gap-6 sm:grid-cols-[minmax(0,0.8fr)_minmax(0,1fr)]">
        <dl className="space-y-3 text-label">
          <div><dt className="text-fg-3">Applies to</dt><dd>{scopeName(m, names)}</dd></div>
          <div><dt className="text-fg-3">Source</dt><dd>{TRUST_LABEL[m.trust]}</dd></div>
          {m.quote && <div><dt className="text-fg-3">Your words</dt><dd className="break-words">“{m.quote}”</dd></div>}
          <p className="text-fg-2">Once you edit it, it counts as your own words, and agents follow it as written.</p>
        </dl>
        <div className="space-y-4">
          {m.kind !== 'episode' && <Tabs variant="segmented" size="sm" value={kind} onChange={setKind} items={[{ value: 'rule', label: 'Rule' }, { value: 'fact', label: 'Fact' }]} />}
          <Field label="Title" required error={titleError}>
            <Input autoFocus value={title} maxLength={400} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <Field label="Details">
            <Textarea rows={8} value={text} maxLength={2000} onChange={(e) => setText(e.target.value)} />
          </Field>
        </div>
      </div>
    </Dialog>
  );
}
