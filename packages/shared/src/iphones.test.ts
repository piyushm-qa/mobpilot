import { describe, expect, it } from 'vitest';
import { IPHONES, iphoneByName, iphoneByType } from './iphones';

describe('iPhone catalogue', () => {
  it('names every model once and gives each product type one model', () => {
    const names = IPHONES.map((m) => m.name);
    expect(new Set(names).size).toBe(names.length);
    const types = IPHONES.flatMap((m) => m.types);
    expect(new Set(types).size).toBe(types.length);
    for (const t of types) expect(t).toMatch(/^iPhone\d+,\d+$/);
  });

  it('covers the iPhone 8 to the iPhone 18 Pro Max', () => {
    for (const name of ['iPhone 8', 'iPhone X', 'iPhone 11', 'iPhone 16e', 'iPhone 17', 'iPhone 17 Pro Max', 'iPhone Air', 'iPhone 17e', 'iPhone 18 Pro', 'iPhone 18 Pro Max']) {
      expect(iphoneByName(name)?.name).toBe(name);
    }
    expect(iphoneByType('iPhone19,3')?.name).toBe('iPhone 18 Pro Max');
    expect(iphoneByType('iPhone19,7')?.name).toBe('iPhone 18 Pro Max');
    expect(iphoneByName('iPhone (iPhone12,1)')?.name).toBe('iPhone 11');
    expect(iphoneByName('iPhone (iPhone20,1)')).toBeUndefined();
  });

  it('keeps each front plausible: island and notch phones have rounded screens, Home-button phones a chin', () => {
    for (const { name, front } of IPHONES) {
      expect(front.bezel, name).toBeGreaterThan(0.02);
      expect(front.bezel, name).toBeLessThan(0.1);
      if (front.cutout === 'home') {
        expect(front.chin, name).toBeGreaterThan(0.2);
        expect(front.cornerPt, name).toBe(0);
      } else {
        expect(front.cutoutPt!.w, name).toBeLessThan(front.widthPt * 0.65); // the 12 mini's notch spans 60% of its narrow screen
        expect(front.cornerPt / front.widthPt, name).toBeGreaterThan(0.08);
      }
    }
  });
});
