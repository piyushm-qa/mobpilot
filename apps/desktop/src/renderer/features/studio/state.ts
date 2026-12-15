import { create } from 'zustand';
import { hasCompanionWeb, type Bounds, type Device, type DevicePlatform, type InspectedNode, type Project, type Surface } from '@mobpilot/shared';

export type MirrorMode = 'interact' | 'inspect';
export type StudioTab = 'agent' | 'inspector' | 'logs';

interface StudioState {
  mode: MirrorMode;
  tab: StudioTab;
  /** App projects with a web panel: which screen the mirror, inspector and logs show. */
  surface: Surface;
  /** Which phone tab the mirror shows: the Android phones or the iPhones. */
  phone: DevicePlatform;
  /** Which web tab is in front, by key (`projectWebTabs`); undefined means the project's first URL. */
  webTab?: string;
  inspected: InspectedNode | null;
  hover: Bounds | null;
  /** Bumped after any input so the mirror grabs a fresh frame immediately. */
  nudge: number;
  setMode: (m: MirrorMode) => void;
  setTab: (t: StudioTab) => void;
  setSurface: (s: Surface) => void;
  setPhone: (p: DevicePlatform) => void;
  setWebTab: (key: string | undefined) => void;
  inspect: (n: InspectedNode | null) => void;
  setHover: (b: Bounds | null) => void;
  poke: () => void;
}

export const useStudio = create<StudioState>((set) => ({
  mode: 'interact',
  tab: 'agent',
  surface: 'app',
  phone: 'android',
  webTab: undefined,
  inspected: null,
  hover: null,
  nudge: 0,
  setMode: (mode) => set({ mode }),
  setTab: (tab) => set({ tab }),
  setSurface: (surface) => set((s) => (s.surface === surface ? s : { surface, inspected: null, hover: null })),
  // The inspector's selection belongs to one screen, so it is cleared with every switch.
  setPhone: (phone) => set((s) => (s.phone === phone ? s : { phone, inspected: null, hover: null })),
  setWebTab: (webTab) => set((s) => (s.webTab === webTab ? s : { webTab, inspected: null, hover: null })),
  inspect: (inspected) => set({ inspected }),
  setHover: (hover) => set({ hover }),
  poke: () => set((s) => ({ nudge: s.nudge + 1 })),
}));

/** Whether the Studio is currently showing the browser for this project. */
export function useShowsWeb(project: Pick<Project, 'platform' | 'startUrl'>): boolean {
  const surface = useStudio((s) => s.surface);
  return project.platform === 'web' || (hasCompanionWeb(project) && surface === 'web');
}

const lastPhoneKey = (platform: DevicePlatform): string => `mobpilot.deviceId.${platform}`;

/** Remembers the phone last used on its platform, so its tab opens on it again. */
export function rememberPhone(platform: DevicePlatform, id: string): void {
  try { localStorage.setItem(lastPhoneKey(platform), id); } catch { /* ignore */ }
}

/** The phone a platform's tab shows: the one used last if it is still connected, else the first one connected. */
export function pickPhone(devices: Device[], platform: DevicePlatform): string | null {
  const online = devices.filter((d) => d.state === 'device' && d.platform === platform);
  let last: string | null = null;
  try { last = localStorage.getItem(lastPhoneKey(platform)); } catch { /* ignore */ }
  return online.find((d) => d.id === last)?.id ?? online[0]?.id ?? null;
}
