import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import type { Project } from '@mobpilot/shared';
import { keys, useSessions, type SessionRow } from '../../lib/data';
import { invalidate } from '../../lib/query';
import { cx, timeAgo } from '../../lib/format';
import { useApp } from '../../store/app';
import { StatusDot, type Tone } from '../../ui';
import { Composer, SESSION_STATUS_LABEL, SESSION_STATUS_TONE } from '../studio/Composer';
import { useSession, type Item } from '../studio/useSession';
import { SessionModelPicker } from '../studio/ModelPicker';

const isLive = (s: SessionRow): boolean => s.live || s.status === 'running' || s.status === 'waiting';

/** Live sessions first, then the most recently active. */
export function orderSessions(list: SessionRow[]): SessionRow[] {
  return [...list].sort((a, b) => Number(isLive(b)) - Number(isLive(a)) || b.updatedAt.localeCompare(a.updatedAt));
}

/** The session the box talks to: the user's pick, else the one writing cases here, else a live one, else the latest. */
export function pickSession(list: SessionRow[], picked?: string | null, prefer?: string): SessionRow | undefined {
  const ordered = orderSessions(list);
  return ordered.find((s) => s.id === picked) ?? ordered.find((s) => s.id === prefer) ?? ordered[0];
}

/** Markdown reduced to plain text for a one-line preview ("**882 cases**" → "882 cases"). */
export function plainLine(md: string): string {
  const line = md.trim().split('\n').map((l) => l.trim()).filter(Boolean).pop() ?? '';
  return line
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|\*|_|`)(\S(?:.*?\S)?)\1/g, '$2')
    .replace(/^(#{1,6}\s+|[-*+]\s+|\d+\.\s+|>\s*)/, '')
    .replace(/\s+/g, ' ');
}

/** One line about what the agent is doing now. */
function latestLine(items: Item[], liveText: string): string {
  if (liveText.trim()) return plainLine(liveText);
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]!;
    if (it.t === 'question' && !it.answer) return `Asks: ${plainLine(it.q.question)}`;
    if (it.t === 'text') return plainLine(it.text);
    if (it.t === 'tool') return `Using ${it.name.replace(/^mcp__mobpilot__/, '').replace(/_/g, ' ')}`;
    if (it.t === 'result') return plainLine(it.summary.split('\n')[0] ?? '');
    if (it.t === 'error') return it.message;
  }
  return '';
}

/** "2 agents": how many are working or waiting for an answer right now. */
function agentsTone(list: SessionRow[]): { count: number; tone: Tone; pulse: boolean } {
  const live = list.filter(isLive);
  const waiting = live.some((s) => s.status === 'waiting');
  return { count: live.length, tone: waiting ? 'warning' : live.length ? 'success' : 'neutral', pulse: live.length > 0 };
}

/** The "N agents" pill; click it to see every session and pick the one to talk to. */
function AgentsMenu({ list, currentId, latest, onPick, onStudio }: { list: SessionRow[]; currentId?: string; latest?: string; onPick: (id: string) => void; onStudio: (sessionId?: string) => void }) {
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
  const { count, tone, pulse } = agentsTone(list);
  return (
    <div ref={ref} className="relative shrink-0">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-haspopup="true" aria-expanded={open} title="Show the agents"
        className={cx('inline-flex h-7 items-center gap-2 rounded-full border px-2.5 text-caption font-medium transition-colors',
          open ? 'border-line-strong bg-surface-3 text-fg' : 'border-line bg-surface-2 text-fg-2 hover:bg-surface-3 hover:text-fg')}>
        <StatusDot tone={tone} pulse={pulse} />
        {count} {count === 1 ? 'agent' : 'agents'}
      </button>
      {open && (
        <div role="menu" aria-label="Agents" className="absolute bottom-full left-0 z-30 mb-2 w-[380px] max-w-[calc(100vw-32px)] rounded-tile border border-line bg-surface-2 p-1 text-label shadow-xl">
          <div className="flex items-center justify-between px-2.5 pt-1.5 pb-1 text-caption text-fg-3">
            <span className="font-bold">Agents</span>
            <span>{count} working · {list.length} in this project</span>
          </div>
          <div className="max-h-[320px] overflow-y-auto">
            {list.length === 0 && <div className="px-2.5 py-3 text-fg-3">No agent session yet.</div>}
            {list.map((s) => (
              <button key={s.id} type="button" role="menuitemradio" aria-checked={s.id === currentId}
                onClick={() => { onPick(s.id); setOpen(false); }}
                className={cx('flex w-full items-start gap-2.5 rounded-control px-2.5 py-2 text-left transition-colors', s.id === currentId ? 'bg-surface-3' : 'hover:bg-surface-3')}>
                <span className="mt-1.5"><StatusDot tone={SESSION_STATUS_TONE[s.status]} pulse={s.status === 'running' || s.status === 'waiting'} /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium" title={s.title}>{s.title}</span>
                  <span className="block text-caption text-fg-3">{SESSION_STATUS_LABEL[s.status]} · {timeAgo(s.updatedAt)}</span>
                  {s.id === currentId && latest && <span className="mt-0.5 line-clamp-2 block text-caption text-fg-2">{latest}</span>}
                </span>
                {s.id === currentId && <Check size={14} className="mt-1 shrink-0 text-accent" />}
              </button>
            ))}
          </div>
          <div className="mt-1 border-t border-line px-1 pt-1">
            {currentId && (
              <button type="button" onClick={() => { setOpen(false); onStudio(currentId); }}
                className="flex w-full items-center gap-2 rounded-control px-2 py-1.5 text-fg-2 hover:bg-surface-3 hover:text-fg">
                <ArrowRight size={13} /> Open this conversation in Studio
              </button>
            )}
            <button type="button" onClick={() => { setOpen(false); onStudio(); }}
              className="flex w-full items-center gap-2 rounded-control px-2 py-1.5 text-fg-2 hover:bg-surface-3 hover:text-fg">
              <ArrowRight size={13} /> Start or manage agents in Studio
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Agent input at the bottom of the Test cases page: watch the cases come in and give the agent
 * instructions without switching to Studio. The "N agents" pill inside the box picks the session.
 */
export function AgentConsole({ project, prefer, onOpenStudio }: { project: Project; prefer?: string; onOpenStudio?: (sessionId?: string) => void }) {
  const sessions = useSessions(project.id, 5000);
  const list = useMemo(() => orderSessions(sessions.data ?? []), [sessions.data]);
  const [picked, setPicked] = useState<string | null>(null);
  const current = pickSession(list, picked, prefer);
  const s = useSession(project.id, current?.id ?? null);
  const go = useApp((st) => st.go);
  const status = s.status ?? current?.status;
  const latest = latestLine(s.items ?? [], s.liveText ?? '');
  const agents = <AgentsMenu list={list} currentId={current?.id} latest={latest} onPick={setPicked}
    onStudio={onOpenStudio ?? ((id) => go('studio', id ? { sessionId: id } : {}))} />;

  const placeholder = status === 'waiting' ? 'Answer the agent, or give it an instruction…'
    : status === 'running' ? 'Give the agent an instruction while it works, e.g. "Add negative cases for OTP"'
      : 'Continue this session: ask for more cases, changes to a module, a re-run…';

  return (
    <section aria-label="Agent" className="border-t border-line bg-surface-1 px-6 py-2.5">
      {current ? (
        <Composer key={current.id} bare projectId={project.id} sessionId={current.id} status={status} placeholder={placeholder}
          toolbar={<div className="flex items-center gap-1">{agents}<SessionModelPicker projectId={project.id} session={current} running={s.model} up align="left" /></div>} onSent={() => invalidate(keys.sessions(project.id))} />
      ) : (
        <div className="flex items-center gap-2.5 text-label">
          {agents}
          <span className="min-w-0 flex-1 truncate text-fg-3">{sessions.loading ? 'Loading sessions…' : 'No agent session yet. Generate test cases, or start one in Studio.'}</span>
        </div>
      )}
    </section>
  );
}
