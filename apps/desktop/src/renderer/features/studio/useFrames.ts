import { useEffect, useRef, useState } from 'react';
import { apiUrl } from '../../lib/api';

/** How long to wait between pictures while the screen does not change. */
const IDLE_MS = 1000;

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

/**
 * Pulls screenshots back-to-back (never overlapping) while the window is
 * visible, and exposes the latest frame as an object URL plus a live FPS.
 * A screen that stays the same is neither redrawn nor photographed at full speed:
 * taking, sending and drawing the same picture slowed the agents and the window.
 * `nudge` (a tap, an agent's action) takes the next picture at once.
 */
export function useFrames(path: string | null, opts: { minIntervalMs?: number; paused?: boolean; nudge?: number } = {}) {
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fps, setFps] = useState(0);
  const urlRef = useRef<string | null>(null);
  const wake = useRef<(() => void) | null>(null);

  const fresh = useRef(false);

  useEffect(() => { fresh.current = true; wake.current?.(); }, [opts.nudge]);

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
    let last: Uint8Array | null = null;
    const min = opts.minIntervalMs ?? 250;
    const sleep = (ms: number) => new Promise<void>((r) => { const t = setTimeout(r, ms); wake.current = () => { clearTimeout(t); r(); }; });

    void (async () => {
      let failures = 0;
      while (!stop) {
        if (document.hidden) { await sleep(800); continue; }
        const started = performance.now();
        let still = false;
        fresh.current = false;
        try {
          const res = await fetch(apiUrl(path, { t: Date.now() }));
          if (!res.ok) throw new Error((await res.text().then((t) => { try { return JSON.parse(t).error as string; } catch { return t; } })) || res.statusText);
          const bytes = new Uint8Array(await res.arrayBuffer());
          if (stop) break;
          still = !!last && sameBytes(last, bytes);
          if (!still) {
            last = bytes;
            const url = URL.createObjectURL(new Blob([bytes], { type: res.headers.get('content-type') ?? 'image/png' }));
            if (urlRef.current) URL.revokeObjectURL(urlRef.current);
            urlRef.current = url;
            setSrc(url);
          }
          setError(null);
          failures = 0;
          const now = performance.now();
          stamps.push(now);
          while (stamps.length && now - stamps[0]! > 3000) stamps.shift();
          setFps(Math.round((stamps.length / 3) * 10) / 10);
        } catch (e) {
          if (stop) break; // an answer for the device or page we just left
          failures++;
          setError(e instanceof Error ? e.message : String(e));
        }
        // Something was done to the screen while this picture was taken: look again at once.
        const every = still && !fresh.current ? Math.max(min, IDLE_MS) : min;
        const wait = failures ? Math.min(5000, 600 * failures) : Math.max(0, every - (performance.now() - started));
        await sleep(wait);
      }
    })();
    return () => { stop = true; wake.current?.(); };
  }, [path, opts.paused, opts.minIntervalMs]);

  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);
  return { src, error, fps };
}
