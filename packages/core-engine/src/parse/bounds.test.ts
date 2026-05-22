import { describe, it, expect } from 'vitest';
import { parseBounds } from './bounds';

describe('parseBounds', () => {
  it('parses an Android bounds string into x/y/width/height', () => {
    expect(parseBounds('[0,0][1080,2400]')).toEqual({
      x: 0, y: 0, width: 1080, height: 2400,
    });
  });

  it('computes width/height from a non-origin rect', () => {
    expect(parseBounds('[100,200][300,500]')).toEqual({
      x: 100, y: 200, width: 200, height: 300,
    });
  });

  it('returns a zero rect for an unparseable string', () => {
    expect(parseBounds('')).toEqual({ x: 0, y: 0, width: 0, height: 0 });
  });
});
