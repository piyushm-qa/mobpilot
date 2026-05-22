import { describe, it, expect } from 'vitest';
import { parseAvdList } from './avd';

describe('parseAvdList', () => {
  it('parses one AVD name per line', () => {
    expect(parseAvdList('Pixel_7_API_34\nPixel_Tablet_API_33\n')).toEqual([
      { name: 'Pixel_7_API_34' },
      { name: 'Pixel_Tablet_API_33' },
    ]);
  });

  it('returns an empty list when there are no AVDs', () => {
    expect(parseAvdList('')).toEqual([]);
  });
});
