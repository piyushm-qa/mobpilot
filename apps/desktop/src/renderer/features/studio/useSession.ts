import { useEffect, useMemo, useRef, useState } from 'react';
import type { AgentQuestion, QuestionAnswer, Session, SessionStatus, StoredEvent, Surface, TodoItem, ToolImage } from '@mobpilot/shared';
import { get, subscribe } from '../../lib/api';
import { invalidate } from '../../lib/query';
import { keys } from '../../lib/data';
import { useStudio } from './state';

export type Item =
  | { t: 'user'; key: string; text: string; ts: string }
  | { t: 'text'; key: string; text: string; ts: string }
  | { t: 'thinking'; key: string; text: string }
  | { t: 'tool'; key: string; id: string; name: string; input: unknown; ts: string; result?: { isError: boolean; text: string; images?: ToolImage[] } }
  | { t: 'question'; key: string; q: AgentQuestion; answer?: QuestionAnswer }
  | { t: 'result'; key: string; isError: boolean; summary: string; costUsd?: number; durationMs?: number }
  | { t: 'error'; key: string; message: string }
  | { t: 'entity'; key: string; entity: string; id: string };

const HIDDEN_TOOLS = new Set(['TodoWrite']);

const APP_TOOLS = /^(tap|long_press|type_text|press_key|swipe|handle_alert|launch_app|install_app|get_ui_tree|check_locator)$/;

/** The screen a MobPilot tool call acts on, if it is tied to one. */
export function toolSurface(toolName: string, input: unknown): Surface | undefined {
  const name = toolName.replace(/^mcp__mobpilot__/, '');
  if (name.startsWith('web_')) return 'web';
  if (APP_TOOLS.test(name)) return 'app';
  const on = (input as { on?: unknown } | null)?.on;
  return on === 'web' || on === 'app' ? on : undefined;
}

/** Folds the persisted event log into chat items; tool results pair by tool_use id. */
export function buildTimeline(events: StoredEvent[]): { items: Item[]; todos: TodoItem[]; status?: SessionStatus; model?: string } {
  const items: Item[] = [];
  const tools = new Map<string, Extract<Item, { t: 'tool' }>>();
  const questions = new Map<string, Extract<Item, { t: 'question' }>>();
  let todos: TodoItem[] = [];
  let status: SessionStatus | undefined;
  let model: string | undefined;
  for (const e of events) {
    const key = String(e.seq);
    switch (e.kind) {
      case 'init': model = e.model; break;
      case 'user': items.push({ t: 'user', key, text: e.text, ts: e.ts }); break;
      case 'text': if (e.text.trim()) items.push({ t: 'text', key, text: e.text, ts: e.ts }); break;
      case 'thinking': if (e.text.trim()) items.push({ t: 'thinking', key, text: e.text }); break;
      case 'tool_use': {
        if (HIDDEN_TOOLS.has(e.toolName)) break;
        const it = { t: 'tool' as const, key, id: e.toolUseId, name: e.toolName, input: e.input, ts: e.ts };
        tools.set(e.toolUseId, it);
        items.push(it);
        break;
      }
      case 'tool_result': {
        const it = tools.get(e.toolUseId);
        if (it) it.result = { isError: e.isError, text: e.text, images: e.images };
        break;
      }
      case 'todos': todos = e.todos; break;
      case 'question': {
        const it = { t: 'question' as const, key, q: e.question };
        questions.set(e.question.id, it);
        items.push(it);
        break;
      }
      case 'answer': { const q = questions.get(e.questionId); if (q) q.answer = e.answer; break; }
      case 'result': items.push({ t: 'result', key, isError: e.isError, summary: e.summary, costUsd: e.costUsd, durationMs: e.durationMs }); break;
      case 'error': items.push({ t: 'error', key, message: e.message }); break;
      case 'status': status = e.status; break;
      case 'entity': items.push({ t: 'entity', key, entity: e.entity, id: e.id }); break;
      default: break;
    }
  }
  return { items, todos, status, model };
}

interface Detail { session: Session & { live: boolean }; events: StoredEvent[]; pending: AgentQuestion[] }

/** Loads a session and keeps it live via the replaying SSE stream. */
export function useSession(projectId: string, sessionId: string | null) {
  const [session, setSession] = useState<(Session & { live: boolean }) | null>(null);
  const [events, setEvents] = useState<StoredEvent[]>([]);
  const [live, setLive] = useState('');
  const [error, setError] = useState<string | null>(null);
  const seen = useRef(new Set<number>());

  useEffect(() => {
    setSession(null); setEvents([]); setLive(''); setError(null);
    seen.current = new Set();
    if (!sessionId) return;
    let off: (() => void) | undefined;
    let cancelled = false;
    const pending: StoredEvent[] = [];
    // Batch with a timer, not requestAnimationFrame: rAF is paused while the window
    // is hidden/occluded, which left answered questions looking open (stale cards).
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Streamed words arrive many times a second: add them to the screen at most every 50 ms.
    let delta = '';
    let deltaTimer: ReturnType<typeof setTimeout> | undefined;
    const flushDelta = () => { deltaTimer = undefined; const t = delta; delta = ''; if (t) setLive((l) => l + t); };
    const dropDelta = () => { if (deltaTimer) clearTimeout(deltaTimer); deltaTimer = undefined; delta = ''; };
    const flush = () => {
      timer = undefined;
      if (!pending.length) return;
      const batch = pending.splice(0);
      setEvents((prev) => [...prev, ...batch]);
    };

    void get<Detail>(`/projects/${projectId}/sessions/${sessionId}`).then((d) => {
      if (cancelled) return;
      for (const e of d.events) seen.current.add(e.seq);
      setSession(d.session);
      setEvents(d.events);
      const since = d.events.at(-1)?.seq ?? -1;
      off = subscribe<StoredEvent>(`/projects/${projectId}/sessions/${sessionId}/stream`, (e) => {
        if (e.kind === 'text_delta') { delta += e.text; if (!deltaTimer) deltaTimer = setTimeout(flushDelta, 50); return; }
        if (seen.current.has(e.seq)) return; // replay after an auto-reconnect
        seen.current.add(e.seq);
        if (e.kind === 'text' || e.kind === 'tool_use' || e.kind === 'result' || e.kind === 'error') { dropDelta(); setLive(''); }
        // App + web panel projects: show the screen the agent is working on right now.
        if (e.kind === 'tool_use') { const s = toolSurface(e.toolName, e.input); if (s) useStudio.getState().setSurface(s); }
        if (e.kind === 'status') {
          setSession((s) => (s ? { ...s, status: e.status, live: e.status === 'running' || e.status === 'waiting' } : s));
          invalidate(keys.sessions(projectId));
        }
        if (e.kind === 'entity' || e.kind === 'result') invalidate(keys.summary(projectId));
        pending.push(e);
        if (!timer) timer = setTimeout(flush, 16);
      }, { query: { since } });
    }).catch((e: Error) => { if (!cancelled) setError(e.message); });

    return () => { cancelled = true; off?.(); if (timer) clearTimeout(timer); dropDelta(); };
  }, [projectId, sessionId]);

  const timeline = useMemo(() => buildTimeline(events), [events]);
  const status = timeline.status ?? session?.status;
  // `status` after the spread: the timeline's own status is undefined until the first status event, and
  // spread last it hid a running session's status for its whole first turn (no Stop button, pass shown as ended).
  return { session, ...timeline, status, liveText: live, error };
}
