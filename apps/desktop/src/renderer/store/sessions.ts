import { create } from 'zustand';
import type { AgentEvent } from '@mobpilot/ai-orchestrator';
import type { ParsedBug } from '../lib/parseBugs';

export interface QASession {
  id: string;
  projectId: string;
  /** User-given title; auto-falls back to flow/package name. */
  name: string;
  /** True once the user has manually renamed — auto-rename stops overriding. */
  nameLocked?: boolean;
  flowName?: string;
  flowId?: string;
  packageName?: string;
  deviceId?: string;
  startedAt: number;
  endedAt?: number;
  /** Full transcript events captured during the run. Replayable. */
  events: AgentEvent[];
  /** Bugs the user added manually during/after the run. */
  manualBugs: ParsedBug[];
}

const STORAGE_PREFIX = 'mobpilot.sessions.';

function key(projectId: string): string {
  return `${STORAGE_PREFIX}${projectId}`;
}

function loadForProject(projectId: string): QASession[] {
  try {
    const raw = localStorage.getItem(key(projectId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as QASession[]) : [];
  } catch {
    return [];
  }
}

function persistForProject(projectId: string, sessions: QASession[]): void {
  try {
    localStorage.setItem(key(projectId), JSON.stringify(sessions));
  } catch (e) {
    // localStorage quota exceeded — drop the oldest events from the largest session
    // and retry. Better to lose history than to throw mid-run.
    console.warn('[sessions] localStorage write failed; trimming', e);
    const trimmed = sessions.map((s) =>
      s.events.length > 100 ? { ...s, events: s.events.slice(-100) } : s,
    );
    try { localStorage.setItem(key(projectId), JSON.stringify(trimmed)); }
    catch { /* give up silently */ }
  }
}

interface SessionsState {
  /** All sessions, keyed by projectId. Lazily loaded per project. */
  byProject: Record<string, QASession[]>;
  loadFor: (projectId: string) => QASession[];
  create: (projectId: string, init: Omit<QASession, 'id' | 'startedAt' | 'projectId' | 'events' | 'manualBugs'> & {
    events?: AgentEvent[];
    manualBugs?: ParsedBug[];
  }) => QASession;
  update: (projectId: string, sessionId: string, patch: Partial<QASession>) => void;
  appendEvent: (projectId: string, sessionId: string, event: AgentEvent) => void;
  remove: (projectId: string, sessionId: string) => void;
  rename: (projectId: string, sessionId: string, name: string) => void;
}

export const useSessionsStore = create<SessionsState>((set, get) => ({
  byProject: {},
  loadFor: (projectId) => {
    const cached = get().byProject[projectId];
    if (cached) return cached;
    const loaded = loadForProject(projectId);
    set((state) => ({ byProject: { ...state.byProject, [projectId]: loaded } }));
    return loaded;
  },
  create: (projectId, init) => {
    const now = Date.now();
    const session: QASession = {
      id: `sess_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      projectId,
      startedAt: now,
      events: init.events ?? [],
      manualBugs: init.manualBugs ?? [],
      name: init.name,
      flowName: init.flowName,
      flowId: init.flowId,
      packageName: init.packageName,
      deviceId: init.deviceId,
      endedAt: init.endedAt,
    };
    set((state) => {
      const prev = state.byProject[projectId] ?? loadForProject(projectId);
      const next = [session, ...prev];
      persistForProject(projectId, next);
      return { byProject: { ...state.byProject, [projectId]: next } };
    });
    return session;
  },
  update: (projectId, sessionId, patch) => {
    set((state) => {
      const prev = state.byProject[projectId] ?? loadForProject(projectId);
      const next = prev.map((s) => (s.id === sessionId ? { ...s, ...patch } : s));
      persistForProject(projectId, next);
      return { byProject: { ...state.byProject, [projectId]: next } };
    });
  },
  appendEvent: (projectId, sessionId, event) => {
    set((state) => {
      const prev = state.byProject[projectId] ?? loadForProject(projectId);
      const next = prev.map((s) =>
        s.id === sessionId ? { ...s, events: [...s.events, event] } : s,
      );
      // Throttled persist — only every 5 events to avoid hammering localStorage.
      const touched = next.find((s) => s.id === sessionId);
      if (touched && touched.events.length % 5 === 0) {
        persistForProject(projectId, next);
      }
      return { byProject: { ...state.byProject, [projectId]: next } };
    });
  },
  remove: (projectId, sessionId) => {
    set((state) => {
      const prev = state.byProject[projectId] ?? loadForProject(projectId);
      const next = prev.filter((s) => s.id !== sessionId);
      persistForProject(projectId, next);
      return { byProject: { ...state.byProject, [projectId]: next } };
    });
  },
  rename: (projectId, sessionId, name) => {
    // Manual rename locks the name — future auto-rename calls won't overwrite it.
    get().update(projectId, sessionId, { name, nameLocked: true });
  },
}));
