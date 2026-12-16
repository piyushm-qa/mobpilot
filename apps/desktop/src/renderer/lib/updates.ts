import { useEffect, useState } from 'react';
import type { UpdateView } from '@mobpilot/shared';
import { confirmDialog } from '../ui';
import { plural } from './format';

const bridge = () => window.mobpilot?.updates;

/** The update state from the main process, kept up to date; null in a build without updates (development, tests). */
export function useUpdates(): UpdateView | null {
  const [view, setView] = useState<UpdateView | null>(null);
  useEffect(() => {
    const b = bridge();
    if (!b) return;
    let alive = true;
    const off = b.onChange((v) => { if (alive) setView(v); });
    void b.get().then((v) => { if (alive && v) setView(v); });
    return () => { alive = false; off(); };
  }, []);
  return view && view.status !== 'unavailable' ? view : null;
}

/** "2 agents and 1 test run", or null when nothing runs. */
export function runningWork(a: { agents: number; runs: number; recordings: number }): string | null {
  const parts = [
    a.agents ? plural(a.agents, 'agent') : null,
    a.runs ? plural(a.runs, 'test run') : null,
    a.recordings ? plural(a.recordings, 'screen recording') : null,
  ].filter((p): p is string => !!p);
  if (!parts.length) return null;
  return parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** Installs the downloaded update; asks first when installing would stop running work. */
export async function installUpdate(version: string): Promise<void> {
  const b = bridge();
  if (!b) return;
  const running = runningWork(await b.activity().catch(() => ({ agents: 0, runs: 0, recordings: 0 })));
  if (running && !(await confirmDialog({
    title: `Install version ${version} now?`, danger: true, confirmLabel: 'Install and restart',
    body: `${running} ${/^1 /.test(running) && !running.includes(' and ') ? 'is' : 'are'} running. Installing stops them; the work is saved, and you can carry each agent on after MobPilot starts again.`,
  }))) return;
  await b.install();
}
