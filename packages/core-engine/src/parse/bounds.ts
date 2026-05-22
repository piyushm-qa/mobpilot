import type { Bounds } from '@mobpilot/shared';

const RE = /\[(\d+),(\d+)]\[(\d+),(\d+)]/;

export function parseBounds(raw: string): Bounds {
  const m = RE.exec(raw);
  if (!m) return { x: 0, y: 0, width: 0, height: 0 };
  const x1 = Number(m[1]);
  const y1 = Number(m[2]);
  const x2 = Number(m[3]);
  const y2 = Number(m[4]);
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}
