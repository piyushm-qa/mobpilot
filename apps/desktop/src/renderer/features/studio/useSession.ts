import { useEffect, useRef, useState } from 'react';
import { HELPER_TOOLS, agentModelLabel, type AgentQuestion, type Handoff, type HandoverSide, type HandoverWhy, type QuestionAnswer, type Session, type SessionStatus, type StoredEvent, type Surface, type TodoItem, type TokenUsage, type ToolImage } from '@mobpilot/shared';
import { get, subscribe } from '../../lib/api';
import { invalidate } from '../../lib/query';
import { keys } from '../../lib/data';
import { useStudio } from './state';

export type Item =
  | { t: 'user'; key: string; text: string; ts: string }
  | { t: 'text'; key: string; text: string; ts: string }
  | { t: 'thinking'; key: string; text: string }
  | { t: 'tool'; key: string; id: string; name: string; input: unknown; ts: string; result?: { isError: boolean; text: string; images?: ToolImage[] }; helper?: HelperView }
  | { t: 'question'; key: string; q: AgentQuestion; answer?: QuestionAnswer }
  | { t: 'result'; key: string; isError: boolean; summary: string; durationMs?: number; turnCostUsd?: number; tokens?: TokenUsage }
  | { t: 'error'; key: string; message: string }
  | { t: 'entity'; key: string; entity: string; id: string }
  /** The agent moved to another model (the user switched it); `model` is the new one. */
  | { t: 'model'; key: string; model: string }
  /** The conversation moved to another account (its account reached its limit), or found none free. */
  | { t: 'account'; key: string; from?: string; to?: string; why: 'limit' | 'signed-out' | 'removed'; resetsAt?: string; what?: string }
  /** A team run's hand-off to or from this agent, as it is now (sent, taken, answered). */
  | { t: 'handoff'; key: string; handoff: Handoff }
  /**
   * The conversation moved to a new one: on another program or model, or on the same one when it grew too long. Pending
   * while the old model writes its note; `brief`: which summary the new agent got ("See what it got").
   */
  | { t: 'handover'; key: string; from: HandoverSide; to: HandoverSide; why: HandoverWhy; pending?: boolean; tokens?: number; note?: boolean; brief?: number }
  /** The conversation was shrunk to fit its model's context window: on request, or by its program itself (`auto`). */
  | { t: 'compacted'; key: string; before?: number; after?: number; auto?: boolean };

/** A Claude Code helper (sub-agent) the agent started, with the steps it took, shown inside its Agent call. */
export interface HelperView {
  status: 'running' | 'done' | 'error';
  type?: string;
  description?: string;
  /** Its last progress line, or what it reported at the end. */
  summary?: string;
  background?: boolean;
  steps: Item[];
}

const HIDDEN_TOOLS = new Set(['TodoWrite']);

const APP_TOOLS = /^(tap|long_press|type_text|press_key|swipe|handle_alert|launch_app|install_app|get_ui_tree|check_locator)$/;

/** The screen a MobPilot tool call acts on, if it is tied to one. */
export function toolSurface(toolName: string, input: unknown): Surface | undefined {
  const name = toolName.replace(/^mcp__mobpilot__/, '');
  if (name.startsWith('web_')) return 'web';
  if (APP_TOOLS.test(name)) return 'app';
  const { on, tab } = (input ?? {}) as { on?: unknown; tab?: unknown };
  if (on === 'web' || on === 'app') return on;
  // A tool that names a web tab works in the browser.
  return typeof tab === 'string' && tab.trim() ? 'web' : undefined;
}

/** The web tab a MobPilot tool call switches the browser to, by key or name, when it names one. */
export function toolTab(toolName: string, input: unknown): string | undefined {
  const tab = (input as { tab?: unknown } | null)?.tab;
  return typeof tab === 'string' && tab.trim() && toolSurface(toolName, input) === 'web' ? tab.trim() : undefined;
}

/**
 * What the session's agent used so far: the sum of the turns that carry their own figures. `uncounted` is
 * the turns that don't (recorded before MobPilot kept per-turn figures), so a total is never passed off as
 * complete when it isn't.
 */
export interface SessionUsage {
  tokens: TokenUsage;
  costUsd: number;
  turns: number;
  /** Of `turns`, those on a model MobPilot has no price for: their tokens are counted, their cost is not known. */
  unpriced: number;
  uncounted: number;
}

type ToolItem = Extract<Item, { t: 'tool' }>;

export interface TimelineView { items: Item[]; todos: TodoItem[]; status?: SessionStatus; model?: string; usage?: SessionUsage }

/** Where an item sits: in the conversation, or among the steps of the helper (`owner`, its Agent call) that took it. */
interface Slot { owner?: string; at: number }

/**
 * Folds the session's event log into chat items as it grows; tool results pair by tool_use id.
 * An item is never changed in place: when its result or answer comes it is replaced by a new object, and
 * every other item stays the same one. So the conversation redraws only the rows that changed. It used to
 * rebuild every row on every event, which kept the window busy through a long session.
 */
export function createTimeline() {
  const items: Item[] = [];
  const tools = new Map<string, Slot>();
  const questions = new Map<string, Slot>();
  const handoffs = new Map<string, Slot>();
  /** A move whose note is being written: the move itself takes its line. */
  let moving: Slot | undefined;
  let todos: TodoItem[] = [];
  let status: SessionStatus | undefined;
  let model: string | undefined;
  const used: SessionUsage = { tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, costUsd: 0, turns: 0, unpriced: 0, uncounted: 0 };

  const read = (slot: Slot): Item => {
    const owner = slot.owner ? tools.get(slot.owner) : undefined;
    return owner ? (read(owner) as ToolItem).helper!.steps[slot.at]! : items[slot.at]!;
  };
  const write = (slot: Slot, it: Item): void => {
    const owner = slot.owner ? tools.get(slot.owner) : undefined;
    if (!owner) { items[slot.at] = it; return; }
    const card = read(owner) as ToolItem;
    const steps = card.helper!.steps.slice();
    steps[slot.at] = it;
    write(owner, { ...card, helper: { ...card.helper!, steps } });
  };
  /** Adds an item: inside its helper's card when a helper took the step, else to the conversation. */
  const push = (parent: string | undefined, it: Item): Slot => {
    const owner = parent ? tools.get(parent) : undefined;
    if (!owner) { items.push(it); return { at: items.length - 1 }; }
    const card = read(owner) as ToolItem;
    const helper = card.helper ?? { status: 'running', steps: [] };
    write(owner, { ...card, helper: { ...helper, steps: [...helper.steps, it] } });
    return { owner: parent, at: helper.steps.length };
  };

  const add = (e: StoredEvent): void => {
    const key = String(e.seq);
    const parent = 'parentToolUseId' in e ? e.parentToolUseId : undefined;
    switch (e.kind) {
      case 'init':
        if (e.model && model && agentModelLabel(e.model) !== agentModelLabel(model)) push(undefined, { t: 'model', key, model: e.model });
        if (e.model) model = e.model;
        break;
      case 'user': push(undefined, { t: 'user', key, text: e.text, ts: e.ts }); break;
      case 'text': if (e.text.trim()) push(parent, { t: 'text', key, text: e.text, ts: e.ts }); break;
      case 'thinking': if (e.text.trim()) push(parent, { t: 'thinking', key, text: e.text }); break;
      case 'tool_use': {
        if (HIDDEN_TOOLS.has(e.toolName)) break;
        const it: ToolItem = { t: 'tool', key, id: e.toolUseId, name: e.toolName, input: e.input, ts: e.ts };
        if (HELPER_TOOLS.includes(e.toolName) && !parent) {
          const input = (e.input ?? {}) as { description?: unknown; subagent_type?: unknown; run_in_background?: unknown };
          it.helper = {
            status: 'running', steps: [],
            ...(typeof input.description === 'string' ? { description: input.description } : {}),
            ...(typeof input.subagent_type === 'string' ? { type: input.subagent_type } : {}),
            ...(input.run_in_background === true ? { background: true } : {}),
          };
        }
        tools.set(e.toolUseId, push(parent, it));
        break;
      }
      case 'tool_result': {
        const slot = tools.get(e.toolUseId);
        if (!slot) break;
        const it = read(slot) as ToolItem;
        const next: ToolItem = { ...it, result: { isError: e.isError, text: e.text, images: e.images } };
        // A helper in the background answers its call at once; it ends with its own helper event.
        if (it.helper && !it.helper.background) next.helper = { ...it.helper, status: e.isError ? 'error' : 'done' };
        write(slot, next);
        break;
      }
      case 'helper': {
        const slot = tools.get(e.id);
        if (!slot) break;
        const it = read(slot) as ToolItem;
        const helper: HelperView = { ...(it.helper ?? { status: 'running', steps: [] }) };
        if (e.background) helper.background = true;
        if (e.type) helper.type = e.type;
        if (e.description) helper.description = e.description;
        if (e.summary) helper.summary = e.summary;
        // Progress lines never undo an end.
        if (e.status !== 'running') helper.status = e.status;
        write(slot, { ...it, helper });
        break;
      }
      // A helper's own task list never replaces the agent's.
      case 'todos': if (!parent) todos = e.todos; break;
      case 'question': questions.set(e.question.id, push(undefined, { t: 'question', key, q: e.question })); break;
      case 'answer': {
        const slot = questions.get(e.questionId);
        if (slot) write(slot, { ...(read(slot) as Extract<Item, { t: 'question' }>), answer: e.answer });
        break;
      }
      case 'result': {
        push(undefined, { t: 'result', key, isError: e.isError, summary: e.summary, durationMs: e.durationMs, turnCostUsd: e.turnCostUsd, tokens: e.tokens });
        if (e.tokens || e.turnCostUsd !== undefined) {
          used.turns++;
          if (e.turnCostUsd !== undefined) used.costUsd += e.turnCostUsd;
          else used.unpriced++;
          if (e.tokens) for (const k of ['input', 'output', 'cacheRead', 'cacheWrite'] as const) used.tokens[k] += e.tokens[k];
        } else used.uncounted++;
        break;
      }
      case 'error': push(undefined, { t: 'error', key, message: e.message }); break;
      case 'handoff': {
        // One card per hand-off, kept up to date where it first appeared.
        const slot = handoffs.get(e.handoff.id);
        if (slot) write(slot, { ...(read(slot) as Extract<Item, { t: 'handoff' }>), handoff: e.handoff });
        else handoffs.set(e.handoff.id, push(undefined, { t: 'handoff', key, handoff: e.handoff }));
        break;
      }
      case 'status': status = e.status; break;
      case 'entity': push(undefined, { t: 'entity', key, entity: e.entity, id: e.id }); break;
      case 'account': push(undefined, { t: 'account', key, from: e.from, to: e.to, why: e.why, resetsAt: e.resetsAt, what: e.what }); break;
      case 'handover': {
        const it: Item = {
          t: 'handover', key, from: e.from, to: e.to, why: e.why,
          ...(e.pending ? { pending: true } : {}), ...(e.tokens ? { tokens: e.tokens } : {}), ...(e.note ? { note: true } : {}), ...(e.brief ? { brief: e.brief } : {}),
        };
        if (moving && !e.pending) {
          write(moving, { ...it, key: read(moving).key });
          moving = undefined;
        } else {
          const slot = push(undefined, it);
          moving = e.pending ? slot : undefined;
        }
        // The new conversation's first model is no change of model to show: the move's line names it. Until it
        // reports, the old program's model is not the one running.
        if (!e.pending) model = undefined;
        break;
      }
      case 'compacted': push(undefined, { t: 'compacted', key, ...(e.before ? { before: e.before } : {}), ...(e.after ? { after: e.after } : {}), ...(e.auto ? { auto: true } : {}) }); break;
      default: break;
    }
  };

  return {
    add: (events: StoredEvent[]): void => { for (const e of events) add(e); },
    view: (): TimelineView => ({ items: items.slice(), todos, status, model, ...(used.turns ? { usage: { ...used, tokens: { ...used.tokens } } } : {}) }),
  };
}

/** The whole event log as chat items. */
export function buildTimeline(events: StoredEvent[]): TimelineView {
  const t = createTimeline();
  t.add(events);
  return t.view();
}

const EMPTY = buildTimeline([]);

interface Detail { session: Session & { live: boolean }; events: StoredEvent[]; pending: AgentQuestion[] }

/** Loads a session and keeps it live via the replaying SSE stream. */
export function useSession(projectId: string, sessionId: string | null) {
  const [session, setSession] = useState<(Session & { live: boolean }) | null>(null);
  const [timeline, setTimeline] = useState<TimelineView>(EMPTY);
  const [live, setLive] = useState('');
  const [error, setError] = useState<string | null>(null);
  const seen = useRef(new Set<number>());

  useEffect(() => {
    setSession(null); setTimeline(EMPTY); setLive(''); setError(null);
    seen.current = new Set();
    if (!sessionId) return;
    let off: (() => void) | undefined;
    let cancelled = false;
    const pending: StoredEvent[] = [];
    const log = createTimeline();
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
      log.add(pending.splice(0));
      setTimeline(log.view());
    };

    void get<Detail>(`/projects/${projectId}/sessions/${sessionId}`).then((d) => {
      if (cancelled) return;
      for (const e of d.events) seen.current.add(e.seq);
      setSession(d.session);
      log.add(d.events);
      setTimeline(log.view());
      // A team run's portal agent: the Studio shows its portal.
      if (d.session.surface?.kind === 'web') { useStudio.getState().setSurface('web'); useStudio.getState().setWebTab(d.session.surface.tab); }
      else if (d.session.surface?.kind === 'app') useStudio.getState().setSurface('app');
      const since = d.events.at(-1)?.seq ?? -1;
      off = subscribe<StoredEvent>(`/projects/${projectId}/sessions/${sessionId}/stream`, (e) => {
        if (e.kind === 'text_delta') {
          // A helper's words show in its card once they are complete, not in the agent's live line.
          if (e.parentToolUseId) return;
          delta += e.text; if (!deltaTimer) deltaTimer = setTimeout(flushDelta, 50); return;
        }
        if (seen.current.has(e.seq)) return; // replay after an auto-reconnect
        seen.current.add(e.seq);
        if (e.kind === 'text' || e.kind === 'tool_use' || e.kind === 'result' || e.kind === 'error') { dropDelta(); setLive(''); }
        // Show the screen the agent is working on right now: the phone or the browser, and the web tab it names.
        if (e.kind === 'tool_use' && !e.parentToolUseId) {
          const studio = useStudio.getState();
          const s = toolSurface(e.toolName, e.input);
          if (s) studio.setSurface(s);
          const tab = toolTab(e.toolName, e.input);
          if (tab) studio.setWebTab(tab);
        }
        if (e.kind === 'status') {
          setSession((s) => (s ? { ...s, status: e.status, live: e.status === 'running' || e.status === 'waiting' } : s));
          invalidate(keys.sessions(projectId));
        }
        if (e.kind === 'handover' && !e.pending) {
          // The conversation runs on its new program and model now.
          setSession((s) => {
            if (!s) return s;
            const { handoverTo: _h, ...rest } = s;
            return { ...rest, harness: e.to.harness, model: e.to.model };
          });
          invalidate(keys.sessions(projectId));
        }
        if (e.kind === 'entity' || e.kind === 'result') invalidate(keys.summary(projectId));
        pending.push(e);
        if (!timer) timer = setTimeout(flush, 16);
      }, { query: { since } });
    }).catch((e: Error) => { if (!cancelled) setError(e.message); });

    return () => { cancelled = true; off?.(); if (timer) clearTimeout(timer); dropDelta(); };
  }, [projectId, sessionId]);

  const status = timeline.status ?? session?.status;
  // `status` after the spread: the timeline's own status is undefined until the first status event, and
  // spread last it hid a running session's status for its whole first turn (no Stop button, pass shown as ended).
  return { session, ...timeline, status, liveText: live, error };
}
