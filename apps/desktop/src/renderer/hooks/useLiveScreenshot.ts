import { useEffect, useState } from 'react';
import { api } from '../api';

/**
 * Returns a continually-refreshed data URL for a device's screen. Polls every
 * `intervalMs` (default 700). Empty deviceId or paused=true → no fetches.
 */
export function useLiveScreenshot(
  deviceId: string | undefined,
  intervalMs = 700,
  paused = false,
): { src: string | null; error: string | null } {
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!deviceId || paused) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const tick = async (): Promise<void> => {
      if (cancelled) return;
      try {
        const res = await fetch(api.screenshotUrl(deviceId));
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        if (cancelled) return;
        const url = URL.createObjectURL(blob);
        setSrc((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return url;
        });
        setError(null);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      }
      if (!cancelled) timer = setTimeout(() => { void tick(); }, intervalMs);
    };

    void tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      setSrc((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
    };
  }, [deviceId, intervalMs, paused]);

  return { src, error };
}
