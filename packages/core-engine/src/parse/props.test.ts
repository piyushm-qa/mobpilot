import { describe, it, expect } from 'vitest';
import { parseGetprop, parseWmSize, parseWmDensity } from './props';

describe('parseGetprop', () => {
  it('parses [key]: [value] lines into a map', () => {
    const map = parseGetprop('[ro.product.model]: [Pixel 7]\n[ro.build.version.sdk]: [34]\n');
    expect(map.get('ro.product.model')).toBe('Pixel 7');
    expect(map.get('ro.build.version.sdk')).toBe('34');
  });

  it('ignores lines that do not match', () => {
    expect(parseGetprop('garbage line\n').size).toBe(0);
  });
});

describe('parseWmSize', () => {
  it('reads a physical size', () => {
    expect(parseWmSize('Physical size: 1080x2400')).toEqual({ width: 1080, height: 2400 });
  });

  it('prefers an override size when present', () => {
    expect(parseWmSize('Physical size: 1080x2400\nOverride size: 720x1280'))
      .toEqual({ width: 720, height: 1280 });
  });
});

describe('parseWmDensity', () => {
  it('reads a density number', () => {
    expect(parseWmDensity('Physical density: 420')).toBe(420);
  });

  it('prefers an override density when present', () => {
    expect(parseWmDensity('Physical density: 420\nOverride density: 240')).toBe(240);
  });

  it('defaults to 0 when absent', () => {
    expect(parseWmDensity('')).toBe(0);
  });
});
