import { useEffect, useState, useRef } from 'react';
import { api } from '../api';

/**
 * Returns a continually-refreshed data URL for a screen. Polls every
 * `intervalMs` (default 700). When `sourceUrl` is null/empty, polling is paused.
 *
 * Works for both Mob (ADB device) and Web (Playwright browser) — the caller
 * passes the right URL builder. Also tracks the duration between successive
 * frames (lastFrameMs) and the instantaneous FPS.
 */
export function useLiveScreenshot(
  sourceUrl: string | null,
  intervalMs = 700,
  paused = false,
): { src: string | null; error: string | null; lastFrameMs: number | null; fps: number | null } {
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastFrameMs, setLastFrameMs] = useState<number | null>(null);
  const [fps, setFps] = useState<number | null>(null);
  const lastFrameTimeRef = useRef<number | null>(null);

  useEffect(() => {
    if (!sourceUrl || paused) {
      lastFrameTimeRef.current = null;
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const tick = async (): Promise<void> => {
      if (cancelled) return;
      const fetchStart = Date.now();
      try {
        const res = await fetch(sourceUrl);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        if (cancelled) return;
        const url = URL.createObjectURL(blob);
        const now = Date.now();

        if (lastFrameTimeRef.current !== null) {
          const delta = now - lastFrameTimeRef.current;
          setLastFrameMs(delta);
          setFps(delta > 0 ? Math.round((1000 / delta) * 10) / 10 : null);
        }
        lastFrameTimeRef.current = now;

        setSrc((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return url;
        });
        setError(null);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      }
      if (!cancelled) {
        const elapsed = Date.now() - fetchStart;
        const delay = Math.max(0, intervalMs - elapsed);
        timer = setTimeout(() => { void tick(); }, delay);
      }
    };

    void tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      lastFrameTimeRef.current = null;
      setSrc((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
    };
  }, [sourceUrl, intervalMs, paused]);

  return { src, error, lastFrameMs, fps };
}

/** Convenience wrapper for ADB device screenshots. */
export function deviceScreenshotUrl(deviceId: string | undefined): string | null {
  return deviceId ? api.screenshotUrl(deviceId) : null;
}

/** Convenience wrapper for Web (Playwright) screenshots. */
export function webScreenshotUrl(projectId: string, startUrl?: string): string | null {
  return projectId ? api.webScreenshotUrl(projectId, startUrl) : null;
}
