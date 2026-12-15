import { describe, expect, it } from 'vitest';
import { tokenBreakdown, tokenCount, usd } from './format';

describe('token and cost formats', () => {
  it('keeps a token count to a few characters', () => {
    expect(tokenCount(850)).toBe('850');
    expect(tokenCount(1000)).toBe('1K');
    expect(tokenCount(9_480)).toBe('9.5K');
    expect(tokenCount(184_312)).toBe('184K');
    // Never "1000K": from just under a million it moves to M.
    expect(tokenCount(999_700)).toBe('1M');
    expect(tokenCount(1_240_000)).toBe('1.2M');
  });

  it('spells out every kind of token for the hover', () => {
    expect(tokenBreakdown({ input: 1204, output: 3410, cacheRead: 170_000, cacheWrite: 9500 }))
      .toBe('Input 1,204 · output 3,410 · cache read 170,000 · cache write 9,500');
  });

  it('shows cents to a tenth below a dollar', () => {
    expect(usd(0.0642)).toBe('$0.064');
    expect(usd(0)).toBe('$0.000');
    expect(usd(4.7)).toBe('$4.70');
  });
});
