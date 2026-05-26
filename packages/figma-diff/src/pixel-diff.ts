import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';

export interface DiffResult {
  width: number;
  height: number;
  mismatchPixels: number;
  mismatchRatio: number;  // 0.0–1.0 of all pixels
  diffPng: Buffer;
}

/**
 * Nearest-neighbor resize of an RGBA PNG. Cheap (~O(w*h)), no deps, good enough
 * for visual-diff at the 0.1 threshold pixelmatch uses. Returns a new PNG.
 */
function resizePng(src: PNG, targetW: number, targetH: number): PNG {
  if (src.width === targetW && src.height === targetH) return src;
  const out = new PNG({ width: targetW, height: targetH });
  const sx = src.width / targetW;
  const sy = src.height / targetH;
  for (let y = 0; y < targetH; y++) {
    const srcY = Math.min(src.height - 1, Math.floor(y * sy));
    for (let x = 0; x < targetW; x++) {
      const srcX = Math.min(src.width - 1, Math.floor(x * sx));
      const srcIdx = (srcY * src.width + srcX) * 4;
      const dstIdx = (y * targetW + x) * 4;
      out.data[dstIdx]     = src.data[srcIdx]!;
      out.data[dstIdx + 1] = src.data[srcIdx + 1]!;
      out.data[dstIdx + 2] = src.data[srcIdx + 2]!;
      out.data[dstIdx + 3] = src.data[srcIdx + 3]!;
    }
  }
  return out;
}

/**
 * Pixel-diffs two PNG buffers and returns the mismatch count plus a diff PNG.
 * If the images differ in size (e.g. device screenshot 1080×2392 vs Figma render
 * 390×844), the reference is auto-resized to match the actual capture. This
 * makes the diff dimensionally fair without forcing the agent to coordinate scales.
 */
export function compareImages(actual: Buffer, reference: Buffer): DiffResult {
  const a = PNG.sync.read(actual);
  const bRaw = PNG.sync.read(reference);
  const b = (a.width === bRaw.width && a.height === bRaw.height)
    ? bRaw
    : resizePng(bRaw, a.width, a.height);

  const diff = new PNG({ width: a.width, height: a.height });
  const mismatchPixels = pixelmatch(
    a.data, b.data, diff.data, a.width, a.height,
    { threshold: 0.1 },
  );
  return {
    width: a.width,
    height: a.height,
    mismatchPixels,
    mismatchRatio: mismatchPixels / (a.width * a.height),
    diffPng: PNG.sync.write(diff),
  };
}
