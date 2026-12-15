import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, LayoutList, Network } from 'lucide-react';
import { APP_SURFACE, ORCHESTRATOR_BOUNDS, orchestratorSettings, type AgentNode, type OrchestratorSettings, type OrchestratorTree, type OrchestratorView, type TeamNode } from '@mobpilot/shared';
import { useOrchestrator, useSettings } from '../../lib/data';
import { Button, Card, EmptyState, Field, FieldError, Input, Skeleton, Switch, Tabs } from '../../ui';
import { AgentChart } from '../orchestrator/AgentChart';
import { AgentTree } from '../orchestrator/AgentTree';
import { AgentPane, TeamPane } from '../orchestrator/AgentDetails';
import type { Selection } from '../orchestrator/tree';
import { cx } from '../../lib/format';

type Save = (patch: Record<string, unknown>, msg?: string) => Promise<boolean>;

const VIEWS: { value: OrchestratorView; label: string }[] = [
  { value: 'recent', label: 'All recent' },
  { value: 'working', label: 'Working now' },
  { value: 'attention', label: 'Needs attention' },
];

/** How the agents are laid out: an indented list, or boxes joined by lines. Remembered. */
type Layout = 'list' | 'tree';
const LAYOUTS = [
  { value: 'list' as const, label: 'List', icon: <LayoutList size={14} /> },
  { value: 'tree' as const, label: 'Tree', icon: <Network size={14} /> },
];
const LAYOUT_KEY = 'mp.orchestrator.layout';
function loadLayout(): Layout {
  try { return localStorage.getItem(LAYOUT_KEY) === 'tree' ? 'tree' : 'list'; } catch { return 'list'; }
}

type NumberField = 'maxAgents' | 'maxPerProject' | 'stalledMinutes';

/** How many agents run at once, the team-run default, and when an agent counts as stuck. */
function LimitsCard({ save }: { save: Save }) {
  const settings = useSettings().data;
  const cur = orchestratorSettings(settings);
  const [form, setForm] = useState<Record<NumberField, string>>({ maxAgents: '', maxPerProject: '', stalledMinutes: '' });
  useEffect(() => {
    setForm({ maxAgents: String(cur.maxAgents), maxPerProject: String(cur.maxPerProject), stalledMinutes: String(cur.stalledMinutes) });
  }, [cur.maxAgents, cur.maxPerProject, cur.stalledMinutes]);
  const error = (k: NumberField): string | undefined => {
    const n = Number(form[k]);
    const b = ORCHESTRATOR_BOUNDS[k];
    return !form[k] || !Number.isInteger(n) || n < b.min || n > b.max ? `Enter a whole number from ${b.min} to ${b.max}` : undefined;
  };
  const fields: NumberField[] = ['maxAgents', 'maxPerProject', 'stalledMinutes'];
  const dirty = fields.some((k) => form[k] !== String(cur[k]));
  const valid = fields.every((k) => !error(k));
  // The limits change rarely: one line says what they are, and the form opens on request.
  const [open, setOpen] = useState(false);
  const input = (k: NumberField, label: string, hint: string) => (
    <Field label={label} hint={hint} error={dirty ? error(k) : undefined}>
      <Input aria-label={label} inputMode="numeric" className="w-24" value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value.replace(/\D/g, '') })} />
    </Field>
  );
  const summary = [
    `Up to ${cur.maxAgents} ${cur.maxAgents === 1 ? 'agent' : 'agents'} at once, ${cur.maxPerProject} per project`,
    `stuck after ${cur.stalledMinutes} ${cur.stalledMinutes === 1 ? 'minute' : 'minutes'} without activity`,
    cur.parallelByDefault ? 'portals tested in parallel by default' : 'one agent per test run by default',
  ].join(' · ');
  return (
    <Card className="px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p className="min-w-0 flex-1 text-label text-fg-2"><span className="mr-2 font-semibold text-fg">Limits</span>{summary}</p>
        <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}
          icon={<ChevronDown size={14} className={cx('transition-transform', open && 'rotate-180')} />}>Change limits</Button>
      </div>
      {open && (
        <div className="mt-3 space-y-4 border-t border-line pt-4">
          <div className="grid gap-4 @3xl:grid-cols-3">
            {input('maxAgents', 'Agents at once', 'Across every project. More agents finish sooner and use more tokens at the same time.')}
            {input('maxPerProject', 'Per project', "A team run's agents wait for a free slot when the project is full. The lead doesn't count: it only plans and waits.")}
            {input('stalledMinutes', 'Stuck after (minutes)', 'An agent with no activity this long is flagged, unless it is waiting on you, a teammate or a script.')}
          </div>
          <div className="flex items-start justify-between gap-4 border-t border-line pt-4">
            <div>
              <div className="text-body-s font-medium">Test portals in parallel by default</div>
              <div className="text-caption text-fg-3">For a project with two or more portals (or a phone and a portal), starting a test run splits it into one agent per portal plus a lead that plans the work. You can still switch it off for a run.</div>
            </div>
            <Switch label="Test portals in parallel by default" checked={cur.parallelByDefault}
              onChange={(v) => void save({ orchestrator: { parallelByDefault: v } }, v ? 'Test runs split by portal by default' : 'Test runs use one agent by default')} />
          </div>
          <div className="flex justify-end">
            <Button variant="primary" disabled={!dirty || !valid}
              onClick={async () => {
                if (await save({ orchestrator: Object.fromEntries(fields.map((k) => [k, Number(form[k])])) as Partial<OrchestratorSettings> }, 'Orchestrator limits saved')) setOpen(false);
              }}>Save</Button>
          </div>
        </div>
      )}
    </Card>
  );
}

function summaryLine(t: OrchestratorTree): string {
  const parts = [
    `${t.counts.working} working`,
    t.counts.waiting ? `${t.counts.waiting} need${t.counts.waiting === 1 ? 's' : ''} your input` : '',
    t.counts.queued ? `${t.counts.queued} waiting for a slot` : '',
    `${t.counts.problems} ${t.counts.problems === 1 ? 'problem' : 'problems'}`,
  ].filter(Boolean);
  return parts.join(' · ');
}

/** The selected node from the latest tree (it refreshes while agents work). */
function findNode(t: OrchestratorTree | undefined, s: Selection | null): AgentNode | TeamNode | undefined {
  if (!t || !s) return undefined;
  for (const p of t.projects) {
    if (p.id !== s.projectId) continue;
    for (const n of p.nodes) {
      if (n.kind === 'team') {
        if (s.kind === 'team' && n.id === s.id) return n;
        const c = n.children.find((x) => x.id === s.id);
        if (s.kind === 'agent' && c) return c;
      } else if (s.kind === 'agent' && n.id === s.id) return n;
    }
  }
  return undefined;
}

/** Portal keys in words, from the team runs in the tree ("admin-panel" → "Admin panel"). */
function surfaceNames(t: OrchestratorTree | undefined): (key: string) => string {
  const names = new Map<string, string>([[APP_SURFACE, 'Phone']]);
  for (const p of t?.projects ?? []) {
    for (const n of p.nodes) {
      if (n.kind === 'team') for (const s of n.surfaces) names.set(s.key, s.name);
      for (const a of n.kind === 'team' ? n.children : [n]) if (a.surface) names.set(a.surface.key, a.surface.name);
    }
  }
  return (key) => names.get(key) ?? (key === 'web' ? 'Any portal' : key);
}

/**
 * Settings → Orchestrator: every agent MobPilot runs, in every project, with its team, its helpers and its
 * problems. Pick one to review it, open its conversation, stop it or carry it on.
 */
export function OrchestratorSection({ save }: { save: Save }) {
  const [view, setView] = useState<OrchestratorView>('recent');
  const [layout, setLayoutState] = useState<Layout>(loadLayout);
  const setLayout = (l: Layout): void => {
    setLayoutState(l);
    try { localStorage.setItem(LAYOUT_KEY, l); } catch { /* not saved; still applies now */ }
  };
  const [fast, setFast] = useState(false);
  const tree = useOrchestrator(view, fast ? 3_000 : 15_000);
  const t = tree.data;
  useEffect(() => { setFast(!!t && t.counts.working + t.counts.queued > 0); }, [t]);
  const [selected, setSelected] = useState<Selection | null>(null);
  const node = findNode(t, selected);
  const names = useMemo(() => surfaceNames(t), [t]);
  // The first agent is shown until the user picks one.
  useEffect(() => {
    if (selected || !t?.projects.length) return;
    const first = t.projects[0]!.nodes[0];
    if (first) setSelected({ kind: first.kind, projectId: t.projects[0]!.id, id: first.id });
  }, [t, selected]);

  return (
    // In a wide pane the section fills the window: the agent list and the review pane each scroll on their own, so
    // a long list or a team with many hand-offs no longer makes the whole page long.
    <div className="flex flex-col gap-4 @5xl:min-h-0 @5xl:flex-1">
      <LimitsCard save={save} />
      <div className="flex flex-wrap items-center gap-3">
        <Tabs variant="segmented" value={view} onChange={setView} items={VIEWS} />
        {t && <span className="text-label text-fg-3">{summaryLine(t)}</span>}
        <Tabs variant="segmented" className="ml-auto" value={layout} onChange={setLayout} items={LAYOUTS} />
      </div>
      {tree.error ? <FieldError>{tree.error.message}</FieldError>
        : !t ? <Skeleton className="h-40" />
          : !t.projects.length ? (
            <EmptyState icon={<Network size={20} />}
              title={view === 'working' ? 'No agents are working now' : view === 'attention' ? 'Nothing needs your attention' : 'No agents in the last 7 days'}
              body={view === 'recent' ? 'Start one from a project’s Studio. Every agent, team run and helper shows up here.' : 'Agents that work or need you show up here as it happens.'}
              action={view !== 'recent' ? <Button size="sm" onClick={() => setView('recent')}>Show all recent agents</Button> : undefined} />
          ) : (
            // Side by side from the same width the panes fill the window: the tree of boxes needs more room.
            <div className={cx('grid items-start gap-4', layout === 'tree'
              ? '@6xl:min-h-0 @6xl:flex-1 @6xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] @6xl:grid-rows-[minmax(0,1fr)]'
              : '@5xl:min-h-0 @5xl:flex-1 @5xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] @5xl:grid-rows-[minmax(0,1fr)]')}>
              <Card className={layout === 'tree' ? 'p-4 @6xl:max-h-full @6xl:overflow-y-auto' : 'p-2 @5xl:max-h-full @5xl:overflow-y-auto'}>
                {layout === 'tree'
                  ? <AgentChart data={t} selected={selected} onSelect={setSelected} />
                  : <AgentTree projects={t.projects} selected={selected} onSelect={setSelected} />}
              </Card>
              <div className={cx('rounded-card', layout === 'tree' ? '@6xl:max-h-full @6xl:overflow-y-auto' : '@5xl:max-h-full @5xl:overflow-y-auto')}>
                {!node ? <Card className="p-5 text-label text-fg-3">Pick an agent or a team run to review it.</Card>
                  : node.kind === 'team'
                    ? <TeamPane team={node} surfaceName={names} onSelect={(id) => setSelected({ kind: 'agent', projectId: node.projectId, id })} />
                    : <AgentPane key={node.id} node={node} surfaceName={names} />}
              </div>
            </div>
          )}
    </div>
  );
}
