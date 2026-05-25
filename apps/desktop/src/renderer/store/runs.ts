import { create } from 'zustand';
import type { RunRecordSummary } from '@mobpilot/report-store';
import type { Project } from '@mobpilot/core-engine';
import { api } from '../api';

interface RunsState {
  runs: RunRecordSummary[];
  projects: Project[];
  selectedRunId: string | null;
  loading: boolean;
  refresh: () => Promise<void>;
  selectRun: (id: string) => void;
}

export const useRunsStore = create<RunsState>((set) => ({
  runs: [],
  projects: [],
  selectedRunId: null,
  loading: false,
  refresh: async () => {
    set({ loading: true });
    try {
      const [runs, projects] = await Promise.all([
        api.listRuns(),
        api.listProjects(),
      ]);
      set({ runs, projects });
    } catch {
      // swallow — server may not be running yet
    } finally {
      set({ loading: false });
    }
  },
  selectRun: (id: string) => set({ selectedRunId: id }),
}));
