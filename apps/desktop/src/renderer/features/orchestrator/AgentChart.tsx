import type { ReactNode } from 'react';
import { ChevronRight, FolderKanban, Network, Sparkles, Users } from 'lucide-react';
import { isWorkingStatus, type OrchestratorTree } from '@mobpilot/shared';
import { cx, plural, timeAgo, usd } from '../../lib/format';
import { StatusDot } from '../../ui';
import { SESSION_STATUS_LABEL, SESSION_STATUS_TONE } from '../studio/Composer';
import { HELPER_STATUS_LABEL, HELPER_STATUS_TONE, MODE_LABEL, TEAM_STATUS_LABEL, TEAM_STATUS_TONE, agentRole, problemCount } from './labels';
import { useAgentTree, type Row, type Selection } from './tree';

type Tree = ReturnType<typeof useAgentTree>;

/** Every box's first line sits at this height, so the lines between boxes meet them there. */
const LINE_Y = 'top-[22px]';

/** A box's mark, name and the lines under it. */
function describe(r: Row): { mark: ReactNode; name: string; lines: ReactNode[]; problems?: number } {
  const it = r.item;
  if (it.kind === 'project') {
    return {
      mark: <FolderKanban size={14} className="text-fg-3" />, name: it.project.name,
      lines: [`${plural(it.agents, 'agent')}${it.project.insights ? ' · Product insights' : ''}`],
    };
  }
  if (it.kind === 'team') {
    const t = it.team;
    return {
      mark: <Users size={14} className="text-fg-3" />, name: t.title, problems: t.issues,
      lines: [
        <span key="s" className="inline-flex items-center gap-1.5"><StatusDot tone={TEAM_STATUS_TONE[t.status]} pulse={t.status === 'running' || t.status === 'planning'} />Team run · {TEAM_STATUS_LABEL[t.status]}</span>,
        t.handoffs.open ? plural(t.handoffs.open, 'open hand-off') : null,
        `${timeAgo(t.lastActivityAt)}${t.costUsd ? ` · ${usd(t.costUsd)}` : ''}`,
      ],
    };
  }
  if (it.kind === 'helper') {
    const h = it.helper;
    return {
      mark: <Sparkles size={13} className="text-fg-3" />, name: h.description,
      lines: [<span key="s" className="inline-flex items-center gap-1.5"><StatusDot tone={HELPER_STATUS_TONE[h.status]} pulse={h.status === 'running'} />Helper · {HELPER_STATUS_LABEL[h.status]}</span>, plural(h.steps, 'step')],
    };
  }
  const a = it.agent;
  // Inside a team run the box before it already names the run: the agent is named by its part in it.
  const name = a.role ? agentRole(a) : a.title;
  const does = MODE_LABEL[a.mode];
  return {
    mark: <StatusDot tone={SESSION_STATUS_TONE[a.status]} pulse={a.status === 'running'} />, name, problems: problemCount(a),
    lines: [
      `${SESSION_STATUS_LABEL[a.status]}${!a.role && does !== name ? ` · ${does}` : ''}`,
      isWorkingStatus(a.status) ? a.stats?.step : null,
      `${timeAgo(a.stats?.lastActivityAt ?? a.updatedAt)}${a.stats?.costUsd ? ` · ${usd(a.stats.costUsd)}` : ''}`,
    ],
  };
}

function Box({ r, tree }: { r: Row; tree: Tree }) {
  const open = tree.isOpen(r);
  const { mark, name, lines, problems } = describe(r);
  return (
    <div {...tree.itemProps(r)}
      className={cx('shrink-0 cursor-pointer rounded-control border px-3 py-2.5 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent',
        r.item.kind === 'project' ? 'w-[176px]' : 'w-[204px]',
        tree.isSelected(r) ? 'border-accent bg-accent-soft' : 'border-line-strong bg-surface-1 hover:bg-surface-2')}>
      <div className="flex items-start gap-2">
        <span className="flex h-5 w-3.5 shrink-0 items-center justify-center">{mark}</span>
        <span className="min-w-0 flex-1 text-body-s leading-5 font-semibold break-words">{name}</span>
        {r.children > 0 && (
          <button type="button" tabIndex={-1} aria-label={open ? 'Close' : `Open, ${r.children} inside`} onClick={(e) => { e.stopPropagation(); tree.toggle(r); }}
            className="flex h-5 shrink-0 items-center gap-0.5 rounded-kbd px-0.5 text-caption text-fg-3 hover:bg-surface-3 hover:text-fg">
            {!open && r.children}<ChevronRight size={13} className={cx('transition-transform', open && 'rotate-90')} />
          </button>
        )}
      </div>
      <div className="pl-[22px] text-caption text-fg-3">
        {lines.map((l, i) => l && <div key={i} className="break-words">{l}</div>)}
        {!!problems && <div className="font-semibold text-danger">{plural(problems, 'problem')}</div>}
      </div>
    </div>
  );
}

/** The boxes under one box, each joined to it by a line. */
function Branch({ rows, all, tree }: { rows: Row[]; all: Row[]; tree: Tree }) {
  return (
    <div>
      {rows.map((r, i) => {
        const first = i === 0;
        const last = i === rows.length - 1;
        const inside = all.filter((x) => x.parent === r.key);
        return (
          <div key={r.key} className={cx('relative flex items-start pl-8', !last && 'pb-3')}>
            <span aria-hidden="true" className={cx('absolute w-4 border-t border-line-strong', LINE_Y, 'left-4')} />
            {first && <span aria-hidden="true" className={cx('absolute left-0 w-4 border-t border-line-strong', LINE_Y)} />}
            {!first && <span aria-hidden="true" className="absolute top-0 left-4 h-[22px] border-l border-line-strong" />}
            {!last && <span aria-hidden="true" className={cx('absolute bottom-0 left-4 border-l border-line-strong', LINE_Y)} />}
            <Box r={r} tree={tree} />
            {inside.length > 0 && <Branch rows={inside} all={all} tree={tree} />}
          </div>
        );
      })}
    </div>
  );
}

/** Every agent as a tree of boxes joined by lines, read left to right. */
export function AgentChart({ data, selected, onSelect }: { data: OrchestratorTree; selected: Selection | null; onSelect: (s: Selection) => void }) {
  const tree = useAgentTree(data.projects, selected, onSelect);
  return (
    <div className="overflow-x-auto p-1">
      <div className="flex w-max items-start">
        <div className="w-[132px] shrink-0 rounded-control border border-line-strong bg-surface-2 px-3 py-2.5">
          <div className="flex items-center gap-2 text-body-s leading-5 font-semibold"><Network size={14} className="shrink-0 text-accent-text" />MobPilot</div>
          <div className="pl-[22px] text-caption text-fg-3">{data.counts.working} working</div>
        </div>
        <div role="tree" aria-label="Agents">
          <Branch rows={tree.visible.filter((r) => !r.parent)} all={tree.visible} tree={tree} />
        </div>
      </div>
    </div>
  );
}
