import { create } from 'zustand';
import type { AgentEvent } from '@mobpilot/ai-orchestrator';

interface AgentState {
  events: AgentEvent[];
  running: boolean;
  deviceId: string;
  setDeviceId: (id: string) => void;
  addEvent: (event: AgentEvent) => void;
  reset: () => void;
  setRunning: (v: boolean) => void;
}

export const useAgentStore = create<AgentState>((set) => ({
  events: [],
  running: false,
  deviceId: '',
  setDeviceId: (id) => set({ deviceId: id }),
  addEvent: (event) => set((s) => ({ events: [...s.events, event] })),
  reset: () => set({ events: [], running: false }),
  setRunning: (v) => set({ running: v }),
}));
