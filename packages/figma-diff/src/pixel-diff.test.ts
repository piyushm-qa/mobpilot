import { describe, it, expect } from 'vitest';
import { PNG } from 'pngjs';
import { compareImages } from './pixel-diff';

/** Builds a tiny solid-color PNG buffer for testing. */
function solidPng(width: number, height: number, rgba: [number, number, number, number]): Buffer {
  const png = new PNG({ width, height });
  for (let i = 0; i < width * height; i++) {
    png.data[i * 4] = rgba[0];
    png.data[i * 4 + 1] = rgba[1];
    png.data[i * 4 + 2] = rgba[2];
    png.data[i * 4 + 3] = rgba[3];
  }
  return PNG.sync.write(png);
}

describe('compareImages', () => {
  it('reports zero mismatch for identical PNGs', () => {
    const a = solidPng(4, 4, [255, 0, 0, 255]);
    const result = compareImages(a, a);
    expect(result.width).toBe(4);
    expect(result.height).toBe(4);
    expect(result.mismatchPixels).toBe(0);
    expect(result.mismatchRatio).toBe(0);
    expect(result.diffPng.length).toBeGreaterThan(0);
  });

  it('reports every pixel mismatched for unrelated colors', () => {
    const red = solidPng(4, 4, [255, 0, 0, 255]);
    const blue = solidPng(4, 4, [0, 0, 255, 255]);
    const result = compareImages(red, blue);
    expect(result.mismatchPixels).toBe(16);
    expect(result.mismatchRatio).toBe(1);
  });

  it('throws ImageSizeMismatchError when dimensions differ', () => {
    const a = solidPng(2, 2, [0, 0, 0, 255]);
    const b = solidPng(4, 4, [0, 0, 0, 255]);
    expect(() => compareImages(a, b)).toThrowError(/image dimensions differ/);
    try {
      compareImages(a, b);
    } catch (err) {
      expect((err as Error).name).toBe('ImageSizeMismatchError');
    }
  });
});
