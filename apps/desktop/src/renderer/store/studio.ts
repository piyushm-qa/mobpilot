import { create } from 'zustand';
import type { AgentEvent } from '@mobpilot/ai-orchestrator';
import type { ToolEntry } from '../components/AgentTranscript';

interface StudioState {
  events: AgentEvent[];
  tools: ToolEntry[];
  running: boolean;
  addEvent: (event: AgentEvent) => void;
  setTools: (updater: (prev: ToolEntry[]) => ToolEntry[]) => void;
  reset: () => void;
  setRunning: (v: boolean) => void;
}

export const useStudioStore = create<StudioState>((set) => ({
  events: [],
  tools: [],
  running: false,
  addEvent: (event) => set((s) => ({ events: [...s.events, event] })),
  setTools: (updater) => set((s) => ({ tools: updater(s.tools) })),
  reset: () => set({ events: [], tools: [], running: false }),
  setRunning: (v) => set({ running: v }),
}));
