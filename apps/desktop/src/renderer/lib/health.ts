import { useEffect, useState } from 'react';
import { API_BASE } from './api';
import { invalidateAll } from './query';

const TIMEOUT_MS = 4000;
const EVERY_MS = 5000;
const RETRY_MS = 1500;
/** Misses in a row before the banner shows. One late answer is a busy computer, not a lost service. */
const MISSES = 3;

/** 'late': the window itself was frozen (drawing a big page), so its timer says nothing about the service. */
async function check(): Promise<'ok' | 'missed' | 'late'> {
  const started = performance.now();
  try {
    return (await fetch(`${API_BASE}/api/v1/health`, { cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) })).ok ? 'ok' : 'missed';
  } catch {
    return performance.now() - started > TIMEOUT_MS + 750 ? 'late' : 'missed';
  }
}

/**
 * Watches the local MobPilot service. While it is unreachable the app shows a
 * reconnect banner; when it answers again every cached query is refetched.
 * That refetch is heavy, so a false alarm must not start it: on a busy computer it made the window
 * miss the next check too, and the banner kept coming back while the service was fine.
 */
export function useServiceHealth(): { online: boolean; since: number | null } {
  const [down, setDown] = useState<number | null>(null);
  useEffect(() => {
    let stop = false;
    let wasDown = false;
    let missed = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      const r = await check();
      if (stop) return;
      if (r === 'missed') missed++;
      else if (r === 'ok') missed = 0;
      if (missed >= MISSES && !wasDown) { wasDown = true; setDown(Date.now()); }
      if (r === 'ok' && wasDown) { wasDown = false; setDown(null); invalidateAll(); }
      timer = setTimeout(() => void tick(), r === 'ok' ? EVERY_MS : RETRY_MS);
    };
    void tick();
    return () => { stop = true; clearTimeout(timer); };
  }, []);
  return { online: down === null, since: down };
}
