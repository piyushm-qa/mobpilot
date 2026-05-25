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
 * Pixel-diffs two PNG buffers and returns the mismatch count plus a diff PNG.
 * Both images must be the same dimensions; otherwise an `ImageSizeMismatchError`
 * is thrown (the HTTP layer maps this to 400).
 */
export function compareImages(actual: Buffer, reference: Buffer): DiffResult {
  const a = PNG.sync.read(actual);
  const b = PNG.sync.read(reference);
  if (a.width !== b.width || a.height !== b.height) {
    const err = new Error(
      `image dimensions differ: ${a.width}x${a.height} vs ${b.width}x${b.height}`,
    );
    err.name = 'ImageSizeMismatchError';
    throw err;
  }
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
