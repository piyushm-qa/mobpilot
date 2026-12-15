import { useState, type ReactNode } from 'react';
import { ArrowRight, MessageSquare, Play, Square } from 'lucide-react';
import { isWorkingStatus, totalTokens, type AgentNode, type Handoff, type TeamNode } from '@mobpilot/shared';
import { post } from '../../lib/api';
import { keys, useAgentDetails } from '../../lib/data';
import { invalidate } from '../../lib/query';
import { clockTime, costSoFar, cx, plural, timeAgo, tokenBreakdown, tokenCount } from '../../lib/format';
import { useApp } from '../../store/app';
import { Badge, Button, Card, Skeleton, StatusDot, confirmDialog, toast, type Tone } from '../../ui';
import { SESSION_STATUS_LABEL, SESSION_STATUS_TONE } from '../studio/Composer';
import { HELPER_STATUS_LABEL, ISSUE_LABEL, MODE_LABEL, TEAM_STATUS_LABEL, TEAM_STATUS_TONE, agentRole, modelAndProgram } from './labels';

const HANDOFF_LABEL: Record<Handoff['status'], string> = { open: 'Waiting', taken: 'Being checked', passed: 'Passed', failed: 'Failed', blocked: 'Blocked', cancelled: 'Cancelled' };
const HANDOFF_TONE: Record<Handoff['status'], Tone> = { open: 'queued', taken: 'running', passed: 'success', failed: 'danger', blocked: 'warning', cancelled: 'neutral' };

const refresh = (projectId: string) => { invalidate(keys.orchestrator); invalidate(keys.sessions(projectId)); };

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-caption text-fg-3">{label}</dt>
      <dd className="text-body-s break-words">{children}</dd>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2 border-t border-line pt-4">
      <h4 className="text-label font-semibold">{title}</h4>
      {children}
    </section>
  );
}

/** The newest hand-offs shown before "Show all": a busy team sends dozens. */
const HANDOFFS_SHOWN = 6;

export function HandoffList({ list, surfaceName }: { list: Handoff[]; surfaceName: (key: string) => string }) {
  const [all, setAll] = useState(false);
  if (!list.length) return <p className="text-caption text-fg-3">No hand-offs yet.</p>;
  const newest = [...list].reverse();
  return (
    <>
      <ul className="space-y-2">
        {(all ? newest : newest.slice(0, HANDOFFS_SHOWN)).map((h) => <HandoffItem key={h.id} h={h} surfaceName={surfaceName} />)}
      </ul>
      {newest.length > HANDOFFS_SHOWN && (
        <Button size="sm" variant="ghost" onClick={() => setAll(!all)}>{all ? `Show the newest ${HANDOFFS_SHOWN}` : `Show all ${newest.length} hand-offs`}</Button>
      )}
    </>
  );
}

/** One hand-off. A long note shows its first lines until opened. */
function HandoffItem({ h, surfaceName }: { h: Handoff; surfaceName: (key: string) => string }) {
  const [open, setOpen] = useState(false);
  const long = !!h.note && (h.note.length > 240 || h.note.split('\n').length > 3);
  return (
    <li className="rounded-control border border-line px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="flex items-center gap-1 text-caption text-fg-3">{surfaceName(h.fromSurface)}<ArrowRight size={11} />{surfaceName(h.toSurface)}</span>
        <span className="flex items-center gap-1.5 text-caption font-semibold text-fg-2"><StatusDot tone={HANDOFF_TONE[h.status]} />{HANDOFF_LABEL[h.status]}</span>
        <span className="ml-auto text-caption text-fg-3">{timeAgo(h.answeredAt ?? h.createdAt)}</span>
      </div>
      <div className="mt-1 text-body-s font-medium break-words">{h.title}</div>
      {h.note && <p className={cx('mt-0.5 text-label whitespace-pre-wrap break-words text-fg-2', long && !open && 'line-clamp-3')}>{h.note}</p>}
      {long && (
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
          className="mt-0.5 rounded-control text-caption font-semibold text-accent-text hover:underline">{open ? 'Show less' : 'Show more'}</button>
      )}
    </li>
  );
}

/** Stop and resume an agent, and open its conversation. */
function AgentActions({ node }: { node: AgentNode }) {
  const go = useApp((s) => s.go);
  const [busy, setBusy] = useState(false);
  const stop = async (dismiss = false) => {
    if (!dismiss && !(await confirmDialog({ title: `Stop "${node.title}"?`, body: 'The agent stops where it is. You can carry it on later with a message.', confirmLabel: 'Stop agent', danger: true }))) return;
    setBusy(true);
    try { await post(`/projects/${node.projectId}/sessions/${node.id}/stop`); toast('success', dismiss ? 'Problem dismissed' : 'Agent stopped'); refresh(node.projectId); }
    catch (e) { toast.error(e, 'Could not stop the agent'); }
    finally { setBusy(false); }
  };
  const resume = async () => {
    setBusy(true);
    try { await post(`/projects/${node.projectId}/sessions/${node.id}/messages`, { text: 'Carry on from where you stopped.' }); toast('success', 'The agent carries on'); refresh(node.projectId); }
    catch (e) { toast.error(e, 'Could not carry the agent on'); }
    finally { setBusy(false); }
  };
  const canStop = isWorkingStatus(node.status) || node.status === 'queued';
  const canResume = node.status === 'interrupted' || node.status === 'error' || node.status === 'stopped';
  // An interrupted or failed agent you won't carry on: mark it stopped so it no longer needs attention.
  const canDismiss = node.status === 'interrupted' || node.status === 'error';
  return (
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="primary" icon={<MessageSquare size={13} />} onClick={() => go('studio', { projectId: node.projectId, sessionId: node.id })}>Open conversation</Button>
      {canResume && <Button size="sm" icon={<Play size={13} />} loading={busy} onClick={() => void resume()}>Resume</Button>}
      {canStop && <Button size="sm" variant="danger" icon={<Square size={13} />} loading={busy} onClick={() => void stop()}>Stop</Button>}
      {canDismiss && <Button size="sm" variant="ghost" loading={busy} onClick={() => void stop(true)}>Dismiss</Button>}
    </div>
  );
}

/** The review pane for one agent: what it is doing, what went wrong, its helpers and hand-offs. */
export function AgentPane({ node, surfaceName }: { node: AgentNode; surfaceName: (key: string) => string }) {
  const working = isWorkingStatus(node.status);
  const details = useAgentDetails(node.projectId, node.id, working ? 5_000 : undefined);
  const d = details.data;
  const stats = node.stats;
  return (
    <Card className="space-y-4 p-5">
      <header className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={SESSION_STATUS_TONE[node.status]} dot>{SESSION_STATUS_LABEL[node.status]}</Badge>
          <span className="text-caption text-fg-3">{agentRole(node)}{node.role ? ` · ${MODE_LABEL[node.mode]}` : ''}</span>
        </div>
        <h3 className="text-h4 font-semibold break-words">{node.title}</h3>
      </header>
      <AgentActions node={node} />
      {d?.question && (
        <div className="rounded-control border border-warning/30 bg-warning-soft/40 px-3 py-2 text-label">
          <span className="font-semibold">Waiting for you:</span> {d.question}
        </div>
      )}
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
        <Fact label="Started">{timeAgo(node.createdAt)} · {clockTime(node.createdAt)}</Fact>
        <Fact label="Last activity">{timeAgo(stats?.lastActivityAt ?? node.updatedAt)}</Fact>
        <Fact label="Current step">{stats?.step ?? 'None yet'}</Fact>
        <Fact label="Tool calls">{stats ? `${stats.toolCalls}${stats.toolErrors ? `, ${stats.toolErrors} failed` : ''}` : '—'}</Fact>
        <Fact label="Model">{modelAndProgram(node) ?? '—'}</Fact>
        <Fact label="Account">{node.account ?? '—'}</Fact>
        <Fact label="Cost so far">{stats ? costSoFar(stats.costUsd, stats.unpriced) : '—'}</Fact>
        <Fact label="Tokens"><span title={stats ? tokenBreakdown(stats.tokens) : undefined}>{stats ? `${tokenCount(totalTokens(stats.tokens))} over ${plural(stats.turns, 'turn')}` : '—'}</span></Fact>
      </dl>
      <Section title="Problems now">
        {node.issues.length === 0 ? <p className="text-caption text-fg-3">None.</p> : (
          <ul className="space-y-2">
            {node.issues.map((i) => (
              <li key={i.kind} className="rounded-control border border-line px-3 py-2">
                <div className="flex items-center gap-2">
                  <Badge tone={i.kind === 'waiting' || i.kind === 'queued' ? 'warning' : 'danger'}>{ISSUE_LABEL[i.kind]}</Badge>
                  <span className="ml-auto text-caption text-fg-3">{timeAgo(i.at)}</span>
                </div>
                <p className="mt-1 text-label break-words whitespace-pre-wrap">{i.message}</p>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title="Failed steps">
        {details.loading && !d ? <Skeleton className="h-10" /> : !d?.problems.length ? <p className="text-caption text-fg-3">No failed steps.</p> : (
          <ul className="space-y-1.5">
            {d.problems.map((p) => (
              <li key={p.seq} className="text-label">
                <span className="text-caption text-fg-3">{clockTime(p.at)} · {p.kind === 'tool' ? p.tool ?? 'Tool call' : 'Error'}</span>
                <p className="break-words whitespace-pre-wrap text-danger">{p.message}</p>
              </li>
            ))}
          </ul>
        )}
      </Section>
      {!!stats?.helpers.length && (
        <Section title="Helpers">
          <ul className="space-y-1.5">
            {[...stats.helpers].reverse().map((h) => (
              <li key={h.id} className="text-label">
                <span className="font-medium break-words">{h.description}</span>
                <span className="text-caption text-fg-3"> · {HELPER_STATUS_LABEL[h.status]} · {plural(h.steps, 'step')}</span>
                {h.summary && <p className="text-caption break-words text-fg-2">{h.summary}</p>}
              </li>
            ))}
          </ul>
        </Section>
      )}
      {node.teamId && d && (
        <Section title="Hand-offs">
          <HandoffList list={d.handoffs} surfaceName={surfaceName} />
        </Section>
      )}
    </Card>
  );
}

/** The review pane for a team run: its agents, hand-offs and the team's actions. */
export function TeamPane({ team, onSelect, surfaceName }: { team: TeamNode; onSelect: (agentId: string) => void; surfaceName: (key: string) => string }) {
  const lead = team.children.find((c) => c.role === 'lead');
  const details = useAgentDetails(team.projectId, lead?.id ?? team.children[0]?.id ?? null, team.status === 'running' ? 5_000 : undefined);
  const [busy, setBusy] = useState(false);
  const act = async (what: 'stop' | 'resume') => {
    if (what === 'stop' && !(await confirmDialog({ title: `Stop the team run "${team.title}"?`, body: 'The lead and every agent of the run stop where they are.', confirmLabel: 'Stop team', danger: true }))) return;
    setBusy(true);
    try { await post(`/orchestrator/teams/${team.projectId}/${team.id}/${what}`); toast('success', what === 'stop' ? 'Team run stopped' : 'The team carries on'); refresh(team.projectId); }
    catch (e) { toast.error(e, what === 'stop' ? 'Could not stop the team' : 'Could not resume the team'); }
    finally { setBusy(false); }
  };
  const go = useApp((s) => s.go);
  const running = team.status === 'running' || team.status === 'planning';
  return (
    <Card className="space-y-4 p-5">
      <header className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={TEAM_STATUS_TONE[team.status]} dot>{TEAM_STATUS_LABEL[team.status]}</Badge>
          <span className="text-caption text-fg-3">Team run · {MODE_LABEL[team.mode]}</span>
        </div>
        <h3 className="text-h4 font-semibold break-words">{team.title}</h3>
      </header>
      <div className="flex flex-wrap gap-2">
        {lead && <Button size="sm" variant="primary" icon={<MessageSquare size={13} />} onClick={() => go('studio', { projectId: team.projectId, sessionId: lead.id })}>Open the lead's conversation</Button>}
        {(team.status === 'interrupted' || team.status === 'error' || team.status === 'stopped') && <Button size="sm" icon={<Play size={13} />} loading={busy} onClick={() => void act('resume')}>Resume team</Button>}
        {running && <Button size="sm" variant="danger" icon={<Square size={13} />} loading={busy} onClick={() => void act('stop')}>Stop team</Button>}
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
        <Fact label="Started">{timeAgo(team.createdAt)}</Fact>
        <Fact label="Last activity">{timeAgo(team.lastActivityAt)}</Fact>
        <Fact label="Surfaces">{team.surfaces.map((s) => s.name).join(', ')}</Fact>
        <Fact label="Cost so far">{costSoFar(team.costUsd, team.unpriced)}</Fact>
        <Fact label="Hand-offs">{team.handoffs.open} open · {team.handoffs.passed} passed · {team.handoffs.failed} failed · {team.handoffs.blocked} blocked</Fact>
        <Fact label="Problems">{team.issues || 'None'}</Fact>
      </dl>
      <Section title="Agents">
        <ul className="space-y-1">
          {team.children.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => onSelect(c.id)} className="flex w-full items-center gap-2 rounded-control px-2 py-1.5 text-left hover:bg-surface-2">
                <Badge tone={SESSION_STATUS_TONE[c.status]} dot>{SESSION_STATUS_LABEL[c.status]}</Badge>
                <span className="min-w-0 flex-1 text-body-s break-words">{agentRole(c)}</span>
                <span className="text-caption text-fg-3">{c.issues.length ? plural(c.issues.length, 'problem') : timeAgo(c.stats?.lastActivityAt ?? c.updatedAt)}</span>
              </button>
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Hand-offs">
        {details.data ? <HandoffList list={details.data.handoffs} surfaceName={surfaceName} /> : <Skeleton className="h-10" />}
      </Section>
    </Card>
  );
}
