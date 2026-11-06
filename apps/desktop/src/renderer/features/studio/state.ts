import { create } from 'zustand';
import { hasCompanionWeb, type Bounds, type InspectedNode, type Project, type Surface } from '@mobpilot/shared';

export type MirrorMode = 'interact' | 'inspect';
export type StudioTab = 'agent' | 'inspector' | 'logs';

interface StudioState {
  mode: MirrorMode;
  tab: StudioTab;
  /** App projects with a web panel: which screen the mirror, inspector and logs show. */
  surface: Surface;
  inspected: InspectedNode | null;
  hover: Bounds | null;
  /** Bumped after any input so the mirror grabs a fresh frame immediately. */
  nudge: number;
  setMode: (m: MirrorMode) => void;
  setTab: (t: StudioTab) => void;
  setSurface: (s: Surface) => void;
  inspect: (n: InspectedNode | null) => void;
  setHover: (b: Bounds | null) => void;
  poke: () => void;
}

export const useStudio = create<StudioState>((set) => ({
  mode: 'interact',
  tab: 'agent',
  surface: 'app',
  inspected: null,
  hover: null,
  nudge: 0,
  setMode: (mode) => set({ mode }),
  setTab: (tab) => set({ tab }),
  setSurface: (surface) => set((s) => (s.surface === surface ? s : { surface, inspected: null, hover: null })),
  inspect: (inspected) => set({ inspected }),
  setHover: (hover) => set({ hover }),
  poke: () => set((s) => ({ nudge: s.nudge + 1 })),
}));

/** Whether the Studio is currently showing the browser for this project. */
export function useShowsWeb(project: Pick<Project, 'platform' | 'startUrl'>): boolean {
  const surface = useStudio((s) => s.surface);
  return project.platform === 'web' || (hasCompanionWeb(project) && surface === 'web');
}
