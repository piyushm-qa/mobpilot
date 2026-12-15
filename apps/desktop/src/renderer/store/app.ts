import { create } from 'zustand';

export type View = 'projects' | 'insights' | 'studio' | 'audit' | 'testcases' | 'bugs' | 'scripts' | 'runs' | 'devices' | 'settings';
export type SettingsSection = 'environment' | 'iphone' | 'drivers' | 'agent' | 'orchestrator' | 'integrations' | 'webhooks' | 'appearance';

interface AppState {
  view: View;
  projectId: string | null;
  deviceId: string | null;
  sessionId: string | null;
  runId: string | null;
  scriptId: string | null;
  /** Open Product insights review (its own project), separate from the QA project above. */
  reviewId: string | null;
  /** Settings tab to open with, e.g. Integrations from a bug's "Connect" button; any other navigation clears it. */
  settingsSection: SettingsSection | null;
  /** Retest or regression pass to open on the Runs page ("View report"); any other navigation clears it. */
  passId: string | null;
  /** Bug to select on the Bugs page (a link from a pass report); any other navigation clears it. */
  bugId: string | null;
  setupOpen: boolean;
  go: (view: View, extra?: Partial<Pick<AppState, 'projectId' | 'sessionId' | 'runId' | 'scriptId' | 'reviewId' | 'settingsSection' | 'passId' | 'bugId'>>) => void;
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
  settingsSection: null,
  passId: null,
  bugId: null,
  setupOpen: false,
  go: (view, extra = {}) => {
    if (extra.projectId !== undefined) write('mobpilot.projectId', extra.projectId);
    set((s) => ({
      view,
      settingsSection: null,
      passId: null,
      bugId: null,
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
