import { describe, it, expect } from 'vitest';
import { delay } from './util';

describe('delay', () => {
  it('resolves after at least the requested time', async () => {
    const start = Date.now();
    await delay(20);
    expect(Date.now() - start).toBeGreaterThanOrEqual(15);
  });
});
