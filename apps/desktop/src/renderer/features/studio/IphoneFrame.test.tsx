// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { IphoneFrame, frameGeometry, frameSpec, iphoneKind } from './IphoneFrame';

afterEach(cleanup);

describe('iPhone frame in Studio', () => {
  it('knows which iPhones have the Dynamic Island, a notch or a Home button', () => {
    for (const name of ['iPhone 14 Pro', 'iPhone 15', 'iPhone 15 Pro Max', 'iPhone 16 Plus', 'iPhone (iPhone18,3)']) expect(iphoneKind(name)).toBe('island');
    for (const name of ['iPhone 11', 'iPhone 12 mini', 'iPhone 13 Pro', 'iPhone 14', 'iPhone 14 Plus', 'iPhone 16e', 'iPhone (iPhone10,3)', 'iPhone (iPhone11,8)']) expect(iphoneKind(name)).toBe('notch');
    for (const name of ['iPhone SE (2nd generation)', 'iPhone SE (3rd generation)', 'iPhone (iPhone10,4)', 'iPhone (iPhone9,1)']) expect(iphoneKind(name)).toBe('home');
    expect(iphoneKind('iPad (iPad13,4)')).toBe('ipad');
    // A name that says nothing: the screen's shape decides.
    expect(iphoneKind('QA iPhone', 1179 / 2556)).toBe('island');
    expect(iphoneKind('QA iPhone', 750 / 1334)).toBe('home');
    expect(iphoneKind('QA iPad', 1668 / 2388)).toBe('ipad');
  });

  it('fits the whole phone in the panel, with the screen in its real proportions', () => {
    const g = frameGeometry(frameSpec('iPhone 15 Pro'), { w: 1179, h: 2556 }, { w: 400, h: 700 });
    expect(g.frame.h).toBeCloseTo(700, 5);
    expect(g.frame.w).toBeLessThanOrEqual(400);
    expect(g.screen.w / g.screen.h).toBeCloseTo(1179 / 2556, 5);
    // A narrow panel limits the width instead.
    const narrow = frameGeometry(frameSpec('iPhone 15 Pro'), { w: 1179, h: 2556 }, { w: 200, h: 900 });
    expect(narrow.frame.w).toBeCloseTo(200, 5);
    expect(narrow.frame.h).toBeLessThan(900);
  });

  it('puts the island at the top centre of the screen and the buttons outside the frame', () => {
    const g = frameGeometry(frameSpec('iPhone 15 Pro'), { w: 1179, h: 2556 }, { w: 400, h: 700 });
    const island = g.parts.find((p) => p.kind === 'island')!;
    expect(island.rect.x + island.rect.w / 2).toBeCloseTo(g.frame.w / 2, 5);
    expect(island.rect.y).toBeGreaterThan(g.screen.y);
    expect(island.rect.y).toBeLessThan(g.screen.y + g.screen.h * 0.05);
    expect(g.screenRadius).toBeGreaterThan(g.screen.w * 0.1);
    expect(g.buttons.filter((b) => b.x < 0)).toHaveLength(3);
    expect(g.buttons.filter((b) => b.x >= g.frame.w)).toHaveLength(1);
  });

  it('draws a Home-button iPhone with a square screen, a chin and a forehead', () => {
    const g = frameGeometry(frameSpec('iPhone SE (3rd generation)'), { w: 750, h: 1334 }, { w: 400, h: 700 });
    expect(g.screenRadius).toBe(0);
    const home = g.parts.find((p) => p.kind === 'home')!;
    expect(home.rect.y).toBeGreaterThan(g.screen.y + g.screen.h);
    expect(g.parts.some((p) => p.kind === 'speaker')).toBe(true);
    expect(g.parts.some((p) => p.kind === 'island' || p.kind === 'notch')).toBe(false);
  });

  it('turns the phone on its side for a landscape screenshot, with the island on the left', () => {
    const g = frameGeometry(frameSpec('iPhone 15 Pro'), { w: 2556, h: 1179 }, { w: 900, h: 500 });
    expect(g.frame.w).toBeGreaterThan(g.frame.h);
    expect(g.screen.w / g.screen.h).toBeCloseTo(2556 / 1179, 5);
    const island = g.parts.find((p) => p.kind === 'island')!;
    expect(island.rect.h).toBeGreaterThan(island.rect.w);
    expect(island.rect.x).toBeLessThan(g.frame.w * 0.1);
    expect(island.rect.y + island.rect.h / 2).toBeCloseTo(g.frame.h / 2, 5);
  });

  it('draws the connected model itself: the iPhone 11 with its notch and thick LCD bezel', () => {
    const eleven = frameSpec('iPhone 11');
    const fifteenPro = frameSpec('iPhone 15 Pro');
    expect(eleven.kind).toBe('notch');
    expect(eleven.padX).toBeGreaterThan(fifteenPro.padX * 1.5);
    expect(eleven.cutout!.w).toBeCloseTo(224 / 414, 5);
    expect(eleven.screenRadius).toBeLessThan(fifteenPro.screenRadius);
    // The same phone shown by product type, before MobPilot has a name for it.
    expect(frameSpec('iPhone (iPhone12,1)')).toEqual(eleven);
  });

  it('knows the iPhone 18 Pro Max in every region, with its smaller island and Camera Control', () => {
    const us = frameSpec('iPhone (iPhone19,3)');
    expect(frameSpec('iPhone (iPhone19,7)')).toEqual(us);
    expect(frameSpec('iPhone 18 Pro Max')).toEqual(us);
    expect(us.kind).toBe('island');
    expect(us.cutout!.w).toBeLessThan(frameSpec('iPhone 17 Pro Max').cutout!.w * 0.7);
    expect(us.buttons.right).toHaveLength(2);
    expect(frameSpec('iPhone 15 Pro').buttons.right).toHaveLength(1);
    // A newer model MobPilot doesn't know yet still gets an island frame.
    expect(frameSpec('iPhone (iPhone20,1)').kind).toBe('island');
  });

  it('renders the screen inside the frame and keeps the island out of the way of taps', () => {
    const { container } = render(<IphoneFrame name="iPhone 15 Pro" natural={{ w: 1179, h: 2556 }}><img alt="Device screen" /></IphoneFrame>);
    expect(container.querySelector('[data-iphone-frame="island"]')).toBeTruthy();
    expect(container.querySelector('img[alt="Device screen"]')).toBeTruthy();
    const parts = Array.from(container.querySelectorAll<HTMLElement>('[aria-hidden="true"].pointer-events-none'));
    expect(parts.length).toBeGreaterThan(0);
  });
});
