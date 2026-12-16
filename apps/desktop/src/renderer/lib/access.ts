import { createContext, useContext, useEffect, useState } from 'react';
import { accessOpen } from '@mobpilot/shared';
import type { AccessView } from '../../preload';

/** A build or page without the bridge (tests, a browser) has no sign-in: MobPilot is open. */
const OPEN: AccessView = { state: { kind: 'open' }, server: '', memoryOnly: false };
const STARTING: AccessView = { state: { kind: 'starting' }, server: '', memoryOnly: false };

const bridge = () => window.mobpilot?.access;

/** True while MobPilot works: signed in, no sign-in in this build, or running work finishing after the offline time ran out. */
export const viewOpen = (v: AccessView): boolean => accessOpen(v.state) || v.graceUntil !== undefined;

/** The sign-in state from the main process, kept up to date. */
export function useAccess(): AccessView {
  const [view, setView] = useState<AccessView>(() => (window.mobpilot?.signIn && bridge() ? STARTING : OPEN));
  useEffect(() => {
    const b = bridge();
    if (!window.mobpilot?.signIn || !b) return;
    let alive = true;
    const off = b.onChange((v) => { if (alive) setView(v); });
    void b.get().then((v) => { if (alive && v) setView(v); });
    return () => { alive = false; off(); };
  }, []);
  return view;
}

/** The sign-in state inside the open app, for the account row and Settings → Your account. */
export const AccessContext = createContext<AccessView | null>(null);
export const useAccessView = (): AccessView | null => useContext(AccessContext);

/** The person's initials for the account row ("Asha Rao" → "AR"). */
export function initials(name: string, email: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length >= 2 ? `${words[0]![0]}${words[words.length - 1]![0]}` : (words[0] ?? email).slice(0, 2);
  return letters.toUpperCase();
}
