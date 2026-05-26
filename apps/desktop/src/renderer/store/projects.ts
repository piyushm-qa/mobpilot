import { create } from 'zustand';

export interface QAProject {
  id: string;
  name: string;
  packageName: string;
  platform: 'Mob' | 'Web';
  env: 'Dev' | 'UAT' | 'Prod';
  module: string;
  description: string;
  // Per-project QA customization (filled in Settings)
  customPromptPre?: string;
  customPromptPost?: string;
  customScript?: string;
  agentBehavior?: string;
  // Figma reference for visual diff
  figmaFileKey?: string;
  figmaNodeId?: string;
  // Project docs (uploaded text content for grounding the agent)
  docs?: string;
  /** Web projects only — initial URL the browser opens to on Run. */
  startUrl?: string;
  createdAt: number;
  updatedAt: number;
}

const STORAGE_KEY = 'mobpilot.projects.v1';

function load(): QAProject[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as QAProject[]) : [];
  } catch {
    return [];
  }
}

function persist(projects: QAProject[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(projects));
}

interface ProjectsState {
  projects: QAProject[];
  create: (input: Omit<QAProject, 'id' | 'createdAt' | 'updatedAt'>) => QAProject;
  update: (id: string, patch: Partial<QAProject>) => void;
  remove: (id: string) => void;
  get: (id: string) => QAProject | undefined;
}

export const useProjectsStore = create<ProjectsState>((set, get) => ({
  projects: load(),
  create: (input) => {
    const now = Date.now();
    const project: QAProject = {
      ...input,
      id: `prj_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      createdAt: now,
      updatedAt: now,
    };
    const next = [project, ...get().projects];
    set({ projects: next });
    persist(next);
    return project;
  },
  update: (id, patch) => {
    const next = get().projects.map((p) =>
      p.id === id ? { ...p, ...patch, updatedAt: Date.now() } : p,
    );
    set({ projects: next });
    persist(next);
  },
  remove: (id) => {
    const next = get().projects.filter((p) => p.id !== id);
    set({ projects: next });
    persist(next);
  },
  get: (id) => get().projects.find((p) => p.id === id),
}));
