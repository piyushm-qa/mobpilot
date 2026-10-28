import { useEffect, useState } from 'react';
import { API_BASE } from './api';
import { invalidateAll } from './query';

/**
 * Watches the local MobPilot service. While it is unreachable the app shows a
 * reconnect banner; when it answers again every cached query is refetched.
 */
export function useServiceHealth(): { online: boolean; since: number | null } {
  const [down, setDown] = useState<number | null>(null);
  useEffect(() => {
    let stop = false;
    let wasDown = false;
    const tick = async () => {
      let ok = false;
      try { ok = (await fetch(`${API_BASE}/api/v1/health`, { cache: 'no-store', signal: AbortSignal.timeout(4000) })).ok; } catch { ok = false; }
      if (stop) return;
      if (!ok && !wasDown) { wasDown = true; setDown(Date.now()); }
      if (ok && wasDown) { wasDown = false; setDown(null); invalidateAll(); }
      setTimeout(() => void tick(), wasDown ? 1500 : 5000);
    };
    void tick();
    return () => { stop = true; };
  }, []);
  return { online: down === null, since: down };
}
