import { useEffect, useRef } from 'react';
import type { ActionEvent } from '@mobpilot/shared';
import { subscribe } from './api';

export type LiveEvent =
  | ActionEvent
  | { type: 'recording.changed'; timestamp: string; target: string; targetKind: 'device' | 'web'; projectId: string; recording: boolean }
  | { type: 'audit.progress'; timestamp: string; projectId: string; step: string; running: boolean; auditId?: string; error?: string };

type Listener = (e: LiveEvent) => void;
const listeners = new Set<Listener>();
let off: (() => void) | null = null;

/** One shared `/live` stream (agent/script actions, recording state, audit progress). */
export function useLiveEvents(fn: Listener): void {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    const l: Listener = (e) => ref.current(e);
    listeners.add(l);
    off ??= subscribe<LiveEvent>('/live', (e) => { for (const x of listeners) x(e); });
    return () => {
      listeners.delete(l);
      if (listeners.size === 0) { off?.(); off = null; }
    };
  }, []);
}
