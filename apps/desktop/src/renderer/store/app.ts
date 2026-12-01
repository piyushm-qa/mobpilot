import { create } from 'zustand';

export type View = 'projects' | 'insights' | 'studio' | 'audit' | 'testcases' | 'bugs' | 'scripts' | 'runs' | 'devices' | 'settings';

interface AppState {
  view: View;
  projectId: string | null;
  deviceId: string | null;
  sessionId: string | null;
  runId: string | null;
  scriptId: string | null;
  /** Open Product insights review (its own project), separate from the QA project above. */
  reviewId: string | null;
  setupOpen: boolean;
  go: (view: View, extra?: Partial<Pick<AppState, 'projectId' | 'sessionId' | 'runId' | 'scriptId' | 'reviewId'>>) => void;
  setProject: (id: string | null) => void;
  setDevice: (id: string | null) => void;
  setSession: (id: string | null) => void;
  openSetup: (open: boolean) => void;
}

const read = (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string | null): void => {
  try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch { /* ignore */ }
};

export const useApp = create<AppState>((set) => ({
  view: read('mobpilot.projectId') ? 'studio' : 'projects',
  projectId: read('mobpilot.projectId'),
  deviceId: read('mobpilot.deviceId'),
  sessionId: null,
  runId: null,
  scriptId: null,
  reviewId: null,
  setupOpen: false,
  go: (view, extra = {}) => {
    if (extra.projectId !== undefined) write('mobpilot.projectId', extra.projectId);
    set((s) => ({
      view,
      ...extra,
      ...(extra.projectId && extra.projectId !== s.projectId ? { sessionId: extra.sessionId ?? null, runId: null, scriptId: null } : {}),
    }));
  },
  setProject: (projectId) => {
    write('mobpilot.projectId', projectId);
    set({ projectId, sessionId: null, runId: null, scriptId: null });
  },
  setDevice: (deviceId) => { write('mobpilot.deviceId', deviceId); set({ deviceId }); },
  setSession: (sessionId) => set({ sessionId }),
  openSetup: (setupOpen) => set({ setupOpen }),
}));
