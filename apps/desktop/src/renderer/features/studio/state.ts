import { create } from 'zustand';
import type { Bounds, InspectedNode } from '@mobpilot/shared';

export type MirrorMode = 'interact' | 'inspect';
export type StudioTab = 'agent' | 'inspector' | 'logs';

interface StudioState {
  mode: MirrorMode;
  tab: StudioTab;
  inspected: InspectedNode | null;
  hover: Bounds | null;
  /** Bumped after any input so the mirror grabs a fresh frame immediately. */
  nudge: number;
  setMode: (m: MirrorMode) => void;
  setTab: (t: StudioTab) => void;
  inspect: (n: InspectedNode | null) => void;
  setHover: (b: Bounds | null) => void;
  poke: () => void;
}

export const useStudio = create<StudioState>((set) => ({
  mode: 'interact',
  tab: 'agent',
  inspected: null,
  hover: null,
  nudge: 0,
  setMode: (mode) => set({ mode }),
  setTab: (tab) => set({ tab }),
  inspect: (inspected) => set({ inspected }),
  setHover: (hover) => set({ hover }),
  poke: () => set((s) => ({ nudge: s.nudge + 1 })),
}));
