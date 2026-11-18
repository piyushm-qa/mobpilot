import { describe, expect, it } from 'vitest';
import { annotateWithin } from './bugs';

const png = Buffer.from('png');
const regions = [{ x: 1, y: 1, width: 2, height: 2, shape: 'rect' as const }];

describe('annotateWithin', () => {
  it('returns the labelled image when the renderer answers in time', async () => {
    expect(await annotateWithin(async () => Buffer.from('labelled'), png, regions, 1000)).toEqual(Buffer.from('labelled'));
  });

  it('gives up after the time limit instead of holding up the bug report', async () => {
    const started = Date.now();
    expect(await annotateWithin(() => new Promise<Buffer>(() => {}), png, regions, 50)).toBeUndefined();
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('returns undefined when the renderer fails', async () => {
    expect(await annotateWithin(async () => { throw new Error('boom'); }, png, regions, 1000)).toBeUndefined();
  });
});
