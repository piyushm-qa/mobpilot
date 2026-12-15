import { describe, expect, it } from 'vitest';
import { analyseLayout, type LayoutBox, type LayoutScreen } from './layout';

/** A 1280×800 window: `page` holds everything. */
const page: LayoutBox = { id: 0, parent: null, kind: 'box', like: 'body', x: 0, y: 0, width: 1280, height: 800 };
const screen = (boxes: LayoutBox[], over: Partial<LayoutScreen> = {}): LayoutScreen => ({ width: 1280, height: 800, unit: 1, textMeasured: true, boxes: [page, ...boxes], ...over });
let id = 0;
const box = (over: Partial<LayoutBox> & Pick<LayoutBox, 'x' | 'y' | 'width' | 'height'>): LayoutBox => ({ id: ++id, parent: 0, kind: 'text', like: 'p', ...over });
/** Rows of 40 px starting at the given tops. */
const rows = (tops: number[], over: (i: number) => Partial<LayoutBox> = () => ({})) => tops.map((y, i) => box({ x: 100, y, width: 1080, height: 40, like: 'li.row', text: `Row ${i + 1}`, ...over(i) }));
const found = (s: LayoutScreen) => analyseLayout(s).map((f) => f.rule);
const texts = (s: LayoutScreen) => analyseLayout(s).map((f) => f.text);

describe('cut-off text', () => {
  it('should report text wider than its box, once per component', () => {
    const field = (y: number, text: string) => box({ kind: 'field', like: 'input.qty', x: 100, y, width: 96, height: 40, text, cut: { what: 'placeholder', need: 168, has: 72 } });
    expect(texts(screen([field(100, 'Select unit of measure'), field(160, 'Select grade of produce')])))
      .toEqual(['placeholder “Select unit of measure” needs 168 px and has 72 px (and 1 more like it here)']);
  });
});

describe('white space', () => {
  it('should report a large empty band between two blocks, and box the band', () => {
    const s = screen([
      box({ x: 100, y: 20, width: 1080, height: 40, text: 'Filters' }),
      box({ x: 100, y: 420, width: 1080, height: 40, text: 'Order 1' }),
      ...rows([470, 520, 570, 620]),
    ]);
    const [f] = analyseLayout(s);
    expect(f).toMatchObject({ rule: 'space', text: '360 px of empty space between “Filters” and “Order 1” (45% of the screen\'s height)', box: { y: 60, height: 360 } });
  });

  it('should report the empty band above the page\'s last block of content', () => {
    const wrap = box({ kind: 'box', like: 'div.wrap', x: 100, y: 0, width: 1080, height: 800 });
    const inside = (over: Partial<LayoutBox>) => box({ parent: wrap.id, x: 100, y: 20, width: 1080, height: 40, ...over });
    const list = box({ kind: 'box', like: 'section', parent: wrap.id, x: 100, y: 560, width: 1080, height: 230 });
    const s = screen([wrap, inside({ text: 'Orders' }), inside({ y: 80, text: 'Filters' }), list, ...[560, 616, 672, 728].map((y, i) => box({ parent: list.id, x: 100, y, width: 1080, height: 40, like: 'li', text: `Order ${i}` }))]);
    expect(texts(s)).toEqual(['440 px of empty space between “Filters” and “Order 0” (55% of the screen\'s height)']);
  });

  it('should say nothing about a footer held at the bottom, a centred form, or the space under the last item', () => {
    const header = () => box({ x: 100, y: 20, width: 1080, height: 40, text: 'Header' });
    expect(found(screen([header(), box({ x: 100, y: 740, width: 1080, height: 40, text: 'Footer' })]))).toEqual([]);
    expect(found(screen([header(), box({ kind: 'field', x: 100, y: 380, width: 1080, height: 40, text: 'Email' })]))).toEqual([]);
    expect(found(screen([header(), ...rows([70, 120, 170])]))).toEqual([]);
  });

  it('should say nothing while the page is loading, or when a panel fills the band', () => {
    const top = box({ x: 100, y: 20, width: 1080, height: 40, text: 'Filters' });
    const low = [box({ x: 100, y: 460, width: 1080, height: 40, text: 'Order 1' }), ...rows([510, 560])];
    expect(found(screen([top, box({ kind: 'box', like: 'div', x: 100, y: 70, width: 1080, height: 300, busy: true }), ...low]))).toEqual([]);
    expect(found(screen([top, box({ kind: 'box', like: 'div.banner', card: true, x: 100, y: 70, width: 1080, height: 380 }), ...low]))).toEqual([]);
  });

  it('should report a panel that is mostly empty, but not one stretched to match its neighbour', () => {
    const card = (x: number) => box({ kind: 'box', like: 'div.card', card: true, x, y: 100, width: 500, height: 400 });
    const a = card(100);
    const title = (p: LayoutBox) => box({ parent: p.id, x: p.x + 20, y: 120, width: 200, height: 30, text: 'Revenue' });
    expect(texts(screen([a, title(a)]))).toEqual(['the bottom 350 px of the panel with “Revenue” is empty (88% of it)']);
    const b = card(640);
    expect(found(screen([a, title(a), b, title(b)]))).toEqual([]);
  });

  describe('a screen split in two', () => {
    /** A picture on the left and a form on the right whose content is at `top`, `height` tall. */
    const split = (top: number, height: number, over: { picture?: number } = {}) => {
      const picture = box({ kind: 'image', like: 'img', x: 0, y: 0, width: over.picture ?? 620, height: 800 });
      const side = box({ kind: 'box', like: 'div.form', x: over.picture ?? 620, y: 0, width: 1280 - (over.picture ?? 620), height: 800 });
      const fields = Array.from({ length: Math.floor((height - 40) / 60) + 1 }, (_, i, all = Math.floor((height - 40) / 60)) => box({ parent: side.id, kind: 'field', like: 'input', x: 700, y: top + i * ((height - 40) / all), width: 400, height: 40, text: i === all ? 'Log in' : `Field ${i + 1}` }));
      return screen([picture, side, ...fields]);
    };

    it('should report the side that is empty below its content', () => {
      expect(texts(split(60, 380))).toEqual(['360 px of empty space below “Log in”: this side of the screen stops near the top and the other is full height']);
    });

    it('should say nothing about a centred form, one that fills its side, or a page beside a menu', () => {
      expect(found(split(220, 360))).toEqual([]);
      expect(found(split(40, 700))).toEqual([]);
      expect(found(split(60, 380, { picture: 260 }))).toEqual([]);
    });
  });

  it('should not call a story section empty: its content stays in view while it scrolls past', () => {
    const top = box({ x: 100, y: 20, width: 1080, height: 40, text: 'Our story' });
    const story = box({ kind: 'box', like: 'section.story', x: 100, y: 70, width: 1080, height: 2000 });
    const held = box({ kind: 'box', like: 'div.sticky', parent: story.id, floating: true, x: 100, y: 70, width: 1080, height: 600 });
    const low = [box({ x: 100, y: 2080, width: 1080, height: 40, text: 'Next' }), ...rows([2130, 2180])];
    expect(found(screen([top, story, held, ...low]))).toEqual([]);
    // Without a held block it is a gap, unless it is far taller than the window: room for a scroll animation.
    expect(found(screen([top, box({ x: 100, y: 800, width: 1080, height: 40, text: 'Next' }), ...rows([850, 900])]))).toEqual(['space']);
    expect(found(screen([top, ...low]))).toEqual([]);
  });

  it('should report everything crammed on one side of a wide window', () => {
    const narrow = (over: Partial<LayoutBox>) => rows([100, 150, 200, 250, 300]).map((r) => ({ ...r, ...over }));
    expect(texts(screen(narrow({ x: 40, width: 500 })))).toEqual(['everything is on the left: 740 px of the 1280 px window is empty on the right']);
    // Centred, or using most of the window: fine.
    expect(found(screen(narrow({ x: 390, width: 500 })))).toEqual([]);
    expect(found(screen(narrow({ x: 40, width: 1000 })))).toEqual([]);
  });
});

describe('gaps, edges and sizes of like items', () => {
  it('should report the one gap that differs', () => {
    expect(texts(screen(rows([100, 156, 212, 360, 416])))).toEqual(['108 px between “Row 3” and “Row 4”; the others here are 16 px']);
  });

  it('should accept even gaps, a small difference, and a gap that holds a heading', () => {
    expect(found(screen(rows([100, 156, 212, 268])))).toEqual([]);
    expect(found(screen(rows([100, 156, 212, 274])))).toEqual([]);
    expect(found(screen([...rows([100, 156, 212, 320, 376]), box({ like: 'h3', x: 100, y: 270, width: 300, height: 30, text: 'Older' })]))).toEqual([]);
  });

  it('should report the item that starts off the line, but not an indented or centred one', () => {
    expect(texts(screen(rows([100, 150, 200, 250], (i) => (i === 2 ? { x: 108 } : {}))))).toEqual(['“Row 3” starts 8 px further right than the 3 items like it']);
    expect(found(screen(rows([100, 150, 200, 250], (i) => (i === 2 ? { x: 140 } : {}))))).toEqual([]);
    expect(found(screen([600, 560, 608, 600].map((x, i) => box({ x, y: 100 + i * 50, width: 2 * (640 - x), height: 40, like: 'li' }))))).toEqual([]);
  });

  it('should report a button of another height in a row', () => {
    const buttons = (heights: number[]) => heights.map((height, i) => box({ kind: 'button', like: 'button', x: 100 + i * 360, y: 100, width: 340, height, text: `B${i}` }));
    expect(texts(screen(buttons([40, 40, 52])))).toEqual(['“B2” is 52 px high; the others beside it are 40 px']);
    expect(found(screen(buttons([40, 40, 42])))).toEqual([]);
    expect(found(screen(buttons([40, 40, 120])))).toEqual([]);
  });
});

describe('overlap', () => {
  const text = (x: number, y: number, t: string, over: Partial<LayoutBox> = {}) => box({ x, y, width: 700, height: 30, text: t, ...over });
  it('should report two texts on top of each other', () => {
    expect(texts(screen([text(100, 100, 'Total'), text(300, 115, 'Rs. 4,500')]))).toEqual(['“Total” and “Rs. 4,500” overlap by 500 px × 15 px']);
  });

  it('should accept a label inside its field, a dialog over the page, and edges that only touch', () => {
    expect(found(screen([box({ kind: 'field', like: 'input', x: 100, y: 100, width: 900, height: 48 }), text(120, 108, 'Email')]))).toEqual([]);
    const dialog = box({ kind: 'box', like: 'dialog', x: 100, y: 90, width: 900, height: 200, floating: true });
    expect(found(screen([text(100, 100, 'Page'), dialog, text(120, 105, 'Dialog', { parent: dialog.id })]))).toEqual([]);
    expect(found(screen([text(100, 100, 'A'), text(100, 128, 'B', { like: 'h2' })]))).toEqual([]);
  });
});

describe('page and images', () => {
  it('should report a page wider than the window', () => {
    expect(texts(screen(rows([100]).map((r) => ({ ...r, width: 1400 })), { pageWidth: 1500 }))[0]).toBe('the page is 220 px wider than the window, so it scrolls sideways; “Row 1” sticks out');
    expect(found(screen(rows([100]), { pageWidth: 1281 }))).toEqual([]);
  });

  it('should report a stretched or missing picture, not a cropped one', () => {
    const img = (image: LayoutBox['image']) => box({ kind: 'image', like: 'img', x: 100, y: 100, width: 1080, height: 300, text: 'Logo', image });
    expect(texts(screen([img({ naturalWidth: 100, naturalHeight: 100, stretched: true, loaded: true })]))[0]).toMatch(/^“Logo” is stretched: shown 1080×300, the picture is 100×100$/);
    expect(texts(screen([img({ naturalWidth: 0, naturalHeight: 0, stretched: false, loaded: true })]))).toEqual(['“Logo” did not load']);
    expect(found(screen([img({ naturalWidth: 100, naturalHeight: 100, stretched: false, loaded: true })]))).toEqual([]);
  });
});

describe('the list', () => {
  it('should keep to two of a kind and eight in all, the most certain first', () => {
    const cut = [1, 2, 3].map((n) => box({ like: `span.${n}`, x: 100, y: n * 60, width: 1080, height: 20, text: `T${n}`, cut: { what: 'text', need: 200, has: 100 } }));
    const s = screen([...cut, ...rows([300, 356, 412, 560, 616])], { pageWidth: 1500 });
    expect(found(s)).toEqual(['cut', 'cut', 'overflow', 'gap']);
  });

  it('should scale with the phone: 8 units, not 8 pixels', () => {
    const phone = (tops: number[]): LayoutScreen => ({ width: 1080, height: 2400, unit: 1080 / 390, textMeasured: false, boxes: [{ ...page, width: 1080, height: 2400 }, ...rows(tops).map((r) => ({ ...r, x: 40, width: 1000 }))] });
    // 20 px more is 7 units on this phone: within what an eye accepts.
    expect(found(phone([100, 180, 260, 360]))).toEqual([]);
    expect(found(phone([100, 180, 260, 460]))).toEqual(['gap']);
  });
});
