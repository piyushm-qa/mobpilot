import { create } from 'zustand';

export type View = 'projects' | 'insights' | 'studio' | 'audit' | 'testcases' | 'bugs' | 'scripts' | 'runs' | 'devices' | 'settings';
export type SettingsSection = 'account' | 'updates' | 'environment' | 'iphone' | 'drivers' | 'agent' | 'orchestrator' | 'memory' | 'integrations' | 'webhooks' | 'appearance';

interface AppState {
  view: View;
  projectId: string | null;
  deviceId: string | null;
  sessionId: string | null;
  /** The session reopened from last time (on start or on going back to a project); cleared once it is shown or changed. */
  restoredSessionId: string | null;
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

/** The session last open in each project, so MobPilot opens it again instead of an empty new-session form. */
const sessionKey = (projectId: string): string => `mobpilot.session.${projectId}`;
const lastSession = (projectId: string | null): string | null => (projectId ? read(sessionKey(projectId)) : null);
const startProject = read('mobpilot.projectId');

export const useApp = create<AppState>((set) => ({
  view: startProject ? 'studio' : 'projects',
  projectId: startProject,
  deviceId: read('mobpilot.deviceId'),
  sessionId: lastSession(startProject),
  restoredSessionId: lastSession(startProject),
  runId: null,
  scriptId: null,
  reviewId: null,
  settingsSection: null,
  passId: null,
  bugId: null,
  setupOpen: false,
  go: (view, extra = {}) => {
    if (extra.projectId !== undefined) write('mobpilot.projectId', extra.projectId);
    set((s) => {
      const projectId = extra.projectId !== undefined ? extra.projectId : s.projectId;
      if (projectId && extra.sessionId) write(sessionKey(projectId), extra.sessionId);
      // Going to another project opens its last session, unless a link names one.
      const switching = !!extra.projectId && extra.projectId !== s.projectId;
      const restored = switching && extra.sessionId === undefined ? lastSession(extra.projectId!) : null;
      return {
        view,
        settingsSection: null,
        passId: null,
        bugId: null,
        ...extra,
        ...(extra.sessionId !== undefined ? { restoredSessionId: null } : {}),
        ...(switching ? { sessionId: extra.sessionId ?? restored, restoredSessionId: restored, runId: null, scriptId: null } : {}),
      };
    });
  },
  setProject: (projectId) => {
    write('mobpilot.projectId', projectId);
    const restored = lastSession(projectId);
    set({ projectId, sessionId: restored, restoredSessionId: restored, runId: null, scriptId: null });
  },
  setDevice: (deviceId) => { write('mobpilot.deviceId', deviceId); set({ deviceId }); },
  setSession: (sessionId) => set((s) => {
    if (s.projectId) write(sessionKey(s.projectId), sessionId);
    return { sessionId, restoredSessionId: null };
  }),
  openSetup: (setupOpen) => set({ setupOpen }),
}));
