import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { AgentNode, HelperRun, OrchestratorProject, TeamNode } from '@mobpilot/shared';

/** What a tree row stands for; a helper row selects its agent. */
export type Selection = { kind: 'team'; projectId: string; id: string } | { kind: 'agent'; projectId: string; id: string };

type RowItem =
  | { kind: 'project'; project: OrchestratorProject; agents: number }
  | { kind: 'team'; team: TeamNode }
  | { kind: 'agent'; agent: AgentNode }
  | { kind: 'helper'; helper: HelperRun };

export interface Row {
  key: string;
  level: number;
  parent?: string;
  /** Rows directly under it; with any, it opens and closes. */
  children: number;
  select?: Selection;
  item: RowItem;
}

const sameSelection = (a: Selection | null, b?: Selection) => !!a && !!b && a.kind === b.kind && a.id === b.id;

function agentRows(n: AgentNode, level: number, parent: string, projectId: string): Row[] {
  const key = `agent:${n.id}`;
  const select: Selection = { kind: 'agent', projectId, id: n.id };
  const helpers = n.stats?.helpers ?? [];
  return [
    { key, level, parent, children: helpers.length, select, item: { kind: 'agent', agent: n } },
    ...helpers.map((h): Row => ({ key: `helper:${n.id}:${h.id}`, level: level + 1, parent: key, children: 0, select, item: { kind: 'helper', helper: h } })),
  ];
}

/** Every row in tree order (closed branches' rows are filtered out when shown). */
export function treeRows(projects: OrchestratorProject[]): Row[] {
  const rows: Row[] = [];
  for (const p of projects) {
    const pkey = `project:${p.id}`;
    const agents = p.nodes.reduce((n, x) => n + (x.kind === 'team' ? x.children.length : 1), 0);
    rows.push({ key: pkey, level: 1, children: p.nodes.length, item: { kind: 'project', project: p, agents } });
    for (const n of p.nodes) {
      if (n.kind === 'agent') { rows.push(...agentRows(n, 2, pkey, p.id)); continue; }
      const tkey = `team:${n.id}`;
      rows.push({ key: tkey, level: 2, parent: pkey, children: n.children.length, select: { kind: 'team', projectId: p.id, id: n.id }, item: { kind: 'team', team: n } });
      for (const c of n.children) rows.push(...agentRows(c, 3, tkey, p.id));
    }
  }
  return rows;
}

/**
 * The agents as a tree: project → team run or single agent → the team's lead and agents → their helpers.
 * Both layouts (list and tree) use it. Keyboard: Up and Down move, Right opens or goes into a branch, Left
 * closes or goes to the parent, Home and End jump, Enter selects.
 */
export function useAgentTree(projects: OrchestratorProject[], selected: Selection | null, onSelect: (s: Selection) => void) {
  const all = useMemo(() => treeRows(projects), [projects]);
  // Projects and teams start open; agents start closed (their helpers hidden).
  const [closed, setClosed] = useState<Set<string>>(() => new Set());
  const [opened, setOpened] = useState<Set<string>>(() => new Set());
  const isOpen = (r: Row) => r.children > 0 && (r.item.kind === 'agent' ? opened.has(r.key) : !closed.has(r.key));
  const visible = useMemo(() => {
    const out: Row[] = [];
    const hidden = new Set<string>();
    for (const r of all) {
      if (r.parent && (hidden.has(r.parent) || !isOpen(all.find((x) => x.key === r.parent)!))) { hidden.add(r.key); continue; }
      out.push(r);
    }
    return out;
  }, [all, closed, opened]); // eslint-disable-line react-hooks/exhaustive-deps
  const [focus, setFocus] = useState<string | null>(null);
  const refs = useRef(new Map<string, HTMLDivElement>());
  const isSelected = (r: Row) => r.item.kind !== 'helper' && sameSelection(selected, r.select);
  const current = visible.find((r) => r.key === focus) ?? visible.find(isSelected) ?? visible[0];

  const toggle = (r: Row, open?: boolean) => {
    const now = isOpen(r);
    const want = open ?? !now;
    if (want === now) return;
    if (r.item.kind === 'agent') setOpened((s) => { const n = new Set(s); if (want) n.add(r.key); else n.delete(r.key); return n; });
    else setClosed((s) => { const n = new Set(s); if (want) n.delete(r.key); else n.add(r.key); return n; });
  };
  const pick = (r: Row) => { if (r.select) onSelect(r.select); else toggle(r); };
  const move = (r: Row | undefined) => {
    if (!r) return;
    setFocus(r.key);
    if (r.select) onSelect(r.select);
    refs.current.get(r.key)?.focus();
  };
  const onKey = (e: KeyboardEvent, r: Row) => {
    const i = visible.findIndex((x) => x.key === r.key);
    const keyMap: Record<string, () => void> = {
      ArrowDown: () => move(visible[i + 1]),
      ArrowUp: () => move(visible[i - 1]),
      Home: () => move(visible[0]),
      End: () => move(visible.at(-1)),
      ArrowRight: () => { if (r.children && !isOpen(r)) toggle(r, true); else if (r.children) move(visible[i + 1]); },
      ArrowLeft: () => { if (isOpen(r)) toggle(r, false); else move(visible.find((x) => x.key === r.parent)); },
      Enter: () => pick(r),
      ' ': () => pick(r),
    };
    const fn = keyMap[e.key];
    if (!fn) return;
    e.preventDefault();
    fn();
  };

  /** What the element of a row needs to work as a tree item. */
  const itemProps = (r: Row) => ({
    ref: (el: HTMLDivElement | null) => { if (el) refs.current.set(r.key, el); else refs.current.delete(r.key); },
    role: 'treeitem',
    'aria-level': r.level,
    'aria-expanded': r.children ? isOpen(r) : undefined,
    'aria-selected': r.select ? isSelected(r) : undefined,
    tabIndex: current?.key === r.key ? 0 : -1,
    onKeyDown: (e: KeyboardEvent) => onKey(e, r),
    onClick: () => { setFocus(r.key); pick(r); },
  });

  return { visible, isOpen, isSelected, toggle, itemProps };
}
