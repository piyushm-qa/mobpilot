import { useEffect, useRef, useState } from 'react';
import { apiUrl } from '../../lib/api';

/**
 * Pulls screenshots back-to-back (never overlapping) while the window is
 * visible, and exposes the latest frame as an object URL plus a live FPS.
 */
export function useFrames(path: string | null, opts: { minIntervalMs?: number; paused?: boolean; nudge?: number } = {}) {
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fps, setFps] = useState(0);
  const urlRef = useRef<string | null>(null);
  const wake = useRef<(() => void) | null>(null);

  useEffect(() => { wake.current?.(); }, [opts.nudge]);

  // Another device or page: drop the last one's frame and error, so neither shows while the first frame loads.
  useEffect(() => {
    setError(null);
    setSrc(null);
    setFps(0);
    if (urlRef.current) { URL.revokeObjectURL(urlRef.current); urlRef.current = null; }
  }, [path]);

  useEffect(() => {
    if (!path || opts.paused) return;
    let stop = false;
    const stamps: number[] = [];
    const min = opts.minIntervalMs ?? 250;
    const sleep = (ms: number) => new Promise<void>((r) => { const t = setTimeout(r, ms); wake.current = () => { clearTimeout(t); r(); }; });

    void (async () => {
      let failures = 0;
      while (!stop) {
        if (document.hidden) { await sleep(800); continue; }
        const started = performance.now();
        try {
          const res = await fetch(apiUrl(path, { t: Date.now() }));
          if (!res.ok) throw new Error((await res.text().then((t) => { try { return JSON.parse(t).error as string; } catch { return t; } })) || res.statusText);
          const blob = await res.blob();
          if (stop) break;
          const url = URL.createObjectURL(blob);
          if (urlRef.current) URL.revokeObjectURL(urlRef.current);
          urlRef.current = url;
          setSrc(url);
          setError(null);
          failures = 0;
          const now = performance.now();
          stamps.push(now);
          while (stamps.length && now - stamps[0]! > 3000) stamps.shift();
          setFps(stamps.length / 3);
        } catch (e) {
          if (stop) break; // an answer for the device or page we just left
          failures++;
          setError(e instanceof Error ? e.message : String(e));
        }
        const wait = failures ? Math.min(5000, 600 * failures) : Math.max(0, min - (performance.now() - started));
        await sleep(wait);
      }
    })();
    return () => { stop = true; wake.current?.(); };
  }, [path, opts.paused, opts.minIntervalMs]);

  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);
  return { src, error, fps };
}
