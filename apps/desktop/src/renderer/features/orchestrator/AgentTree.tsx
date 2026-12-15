import type { ReactNode } from 'react';
import { ChevronRight, FolderKanban, Users, Sparkles } from 'lucide-react';
import { isWorkingStatus, type AgentNode, type HelperRun, type OrchestratorProject, type TeamNode } from '@mobpilot/shared';
import { cx, timeAgo, usd } from '../../lib/format';
import { StatusDot } from '../../ui';
import { SESSION_STATUS_LABEL, SESSION_STATUS_TONE } from '../studio/Composer';
import { HELPER_STATUS_LABEL, HELPER_STATUS_TONE, MODE_LABEL, TEAM_STATUS_LABEL, TEAM_STATUS_TONE, agentRole, modelName, problemCount } from './labels';
import { useAgentTree, type Row, type Selection } from './tree';

function Meta({ children }: { children: ReactNode }) {
  return <span className="text-caption text-fg-3">{children}</span>;
}

function AgentRowBody({ n }: { n: AgentNode }) {
  const problems = problemCount(n);
  const working = isWorkingStatus(n.status);
  return (
    <>
      <StatusDot tone={SESSION_STATUS_TONE[n.status]} pulse={n.status === 'running'} />
      <span className="min-w-0 flex-1">
        <span className="block text-body-s font-medium break-words">{n.title}</span>
        <span className="flex flex-wrap items-center gap-x-2">
          <Meta>{agentRole(n)}</Meta>
          {n.role && <Meta>· {MODE_LABEL[n.mode]}</Meta>}
          <Meta>· {SESSION_STATUS_LABEL[n.status]}</Meta>
          {modelName(n) && <Meta>· {modelName(n)}</Meta>}
          {working && n.stats?.step && <Meta>· {n.stats.step}</Meta>}
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-end">
        {problems > 0 && <span className="text-caption font-semibold text-danger">{problems === 1 ? '1 problem' : `${problems} problems`}</span>}
        <Meta>{timeAgo(n.stats?.lastActivityAt ?? n.updatedAt)}{n.stats?.costUsd ? ` · ${usd(n.stats.costUsd)}` : ''}</Meta>
      </span>
    </>
  );
}

function TeamRowBody({ t }: { t: TeamNode }) {
  const members = t.children.filter((c) => c.role !== 'lead').length;
  return (
    <>
      <StatusDot tone={TEAM_STATUS_TONE[t.status]} pulse={t.status === 'running' || t.status === 'planning'} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-body-s font-semibold break-words"><Users size={13} className="shrink-0 text-fg-3" />{t.title}</span>
        <span className="flex flex-wrap items-center gap-x-2">
          <Meta>Team run · {MODE_LABEL[t.mode]}</Meta>
          <Meta>· {members === 1 ? '1 agent' : `${members} agents`} · {t.surfaces.map((s) => s.name).join(', ')}</Meta>
          <Meta>· {TEAM_STATUS_LABEL[t.status]}</Meta>
          {t.handoffs.open > 0 && <Meta>· {t.handoffs.open} open hand-off{t.handoffs.open === 1 ? '' : 's'}</Meta>}
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-end">
        {t.issues > 0 && <span className="text-caption font-semibold text-danger">{t.issues === 1 ? '1 problem' : `${t.issues} problems`}</span>}
        <Meta>{timeAgo(t.lastActivityAt)}{t.costUsd ? ` · ${usd(t.costUsd)}` : ''}</Meta>
      </span>
    </>
  );
}

function HelperRowBody({ h }: { h: HelperRun }) {
  return (
    <>
      <StatusDot tone={HELPER_STATUS_TONE[h.status]} pulse={h.status === 'running'} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-label break-words"><Sparkles size={12} className="shrink-0 text-fg-3" />{h.description}</span>
        <Meta>Helper{h.type ? ` (${h.type})` : ''} · {HELPER_STATUS_LABEL[h.status]} · {h.steps === 1 ? '1 step' : `${h.steps} steps`}{h.background ? ' · in the background' : ''}</Meta>
      </span>
    </>
  );
}

function ProjectRowBody({ p, agents }: { p: OrchestratorProject; agents: number }) {
  return (
    <>
      <FolderKanban size={14} className="shrink-0 text-fg-3" />
      <span className="min-w-0 flex-1 text-body-s font-semibold break-words">{p.name}{p.insights ? <span className="ml-1.5 font-normal text-fg-3">Product insights</span> : null}</span>
      <Meta>{agents === 1 ? '1 agent' : `${agents} agents`}</Meta>
    </>
  );
}

function RowBody({ r }: { r: Row }) {
  switch (r.item.kind) {
    case 'project': return <ProjectRowBody p={r.item.project} agents={r.item.agents} />;
    case 'team': return <TeamRowBody t={r.item.team} />;
    case 'agent': return <AgentRowBody n={r.item.agent} />;
    case 'helper': return <HelperRowBody h={r.item.helper} />;
  }
}

/** Every agent as an indented list, one row each. `AgentChart` shows the same as a tree of boxes. */
export function AgentTree({ projects, selected, onSelect }: { projects: OrchestratorProject[]; selected: Selection | null; onSelect: (s: Selection) => void }) {
  const { visible, isOpen, isSelected, toggle, itemProps } = useAgentTree(projects, selected, onSelect);
  return (
    <div role="tree" aria-label="Agents" className="space-y-0.5">
      {visible.map((r) => {
        const open = isOpen(r);
        return (
          <div key={r.key} {...itemProps(r)}
            style={{ paddingLeft: 8 + (r.level - 1) * 20 }}
            className={cx('flex cursor-pointer items-center gap-2.5 rounded-control py-2 pr-3 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent',
              isSelected(r) ? 'bg-accent-soft' : 'hover:bg-surface-2')}>
            <span className="flex w-4 shrink-0 justify-center">
              {r.children > 0 && (
                <button type="button" tabIndex={-1} aria-label={open ? 'Close' : 'Open'} onClick={(e) => { e.stopPropagation(); toggle(r); }} className="text-fg-3 hover:text-fg">
                  <ChevronRight size={13} className={cx('transition-transform', open && 'rotate-90')} />
                </button>
              )}
            </span>
            <RowBody r={r} />
          </div>
        );
      })}
    </div>
  );
}
