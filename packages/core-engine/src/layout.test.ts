import { describe, expect, it } from 'vitest';
import { analyseLayout, type UiNode } from '@mobpilot/shared';
import { layoutFromTree } from './layout';

const node = (over: Partial<UiNode> & { b: [number, number, number, number] }): UiNode => {
  const { b, ...rest } = over;
  return { text: '', resourceId: '', className: 'android.view.View', contentDesc: '', clickable: false, enabled: true, focused: false, children: [], bounds: { x: b[0], y: b[1], width: b[2], height: b[3] }, ...rest };
};
const label = (text: string, y: number, id = 'com.shop:id/row') => node({ className: 'android.widget.TextView', text, resourceId: id, b: [48, y, 984, 120] });
const screen = (children: UiNode[]) => node({ className: 'android.widget.FrameLayout', b: [0, 0, 1080, 2400], children });

describe('layout of a phone screen', () => {
  it('should find the uneven gap in a list from the screen tree', () => {
    const s = layoutFromTree(screen([100, 264, 428, 820, 984].map((y, i) => label(`Order ${i + 1}`, y))))!;

    expect(s).toMatchObject({ width: 1080, height: 2400, textMeasured: false });
    expect(analyseLayout(s).map((f) => f.text)).toEqual(['272 px between “Order 3” and “Order 4”; the others here are 44 px']);
  });

  it('should find a large empty area, but not the space above a button held at the bottom', () => {
    const rows = [label('Cart', 100, 'com.shop:id/title'), label('Total', 1300, 'com.shop:id/total'), ...[1440, 1580, 1720].map((y) => label('Line', y))];
    expect(analyseLayout(layoutFromTree(screen(rows))!).map((f) => f.rule)).toEqual(['space']);

    const form = [label('Name', 100, 'a'), label('Phone', 260, 'b'), label('City', 420, 'c'), label('Area', 580, 'd'), node({ className: 'android.widget.Button', text: 'Save', clickable: true, b: [48, 2240, 984, 140] })];
    expect(analyseLayout(layoutFromTree(screen(form))!)).toEqual([]);
  });

  it('should not judge a screen whose tree holds almost nothing (Flutter, a game, a web view)', () => {
    expect(layoutFromTree(screen([node({ className: 'android.view.View', contentDesc: 'canvas', b: [0, 0, 1080, 2400] })]))).toBeUndefined();
  });

  it('should leave out the system bars and what is off the screen', () => {
    const s = layoutFromTree(screen([
      ...[100, 264, 428, 592, 756].map((y) => label('Row', y)),
      label('Below the fold', 2500),
      { ...label('12:30', 0), packageName: 'com.android.systemui' },
    ]))!;
    expect(s.boxes.map((b) => b.text).filter(Boolean)).toEqual(['Row', 'Row', 'Row', 'Row', 'Row']);
  });
});
