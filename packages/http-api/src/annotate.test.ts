import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { annotatePng, decodePng, encodePng } from './annotate';

const solid = (w: number, h: number, rgb: [number, number, number]) => {
  const data = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([...rgb, 255], i * 4);
  return encodePng({ width: w, height: h, data });
};
const px = (img: ReturnType<typeof decodePng>, x: number, y: number) => [...img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 3)];

describe('bug highlight annotation', () => {
  it('round-trips RGBA PNGs', () => {
    const img = decodePng(solid(30, 20, [10, 200, 30]));
    expect(img).toMatchObject({ width: 30, height: 20 });
    expect(px(img, 29, 19)).toEqual([10, 200, 30]);
  });

  it('decodes RGB PNGs with Sub/Up/Paeth filters (adb/Playwright output)', () => {
    // 3x2 RGB, row 0 filter 1 (Sub), row 1 filter 4 (Paeth) over a constant colour.
    const raw = Buffer.from([1, 50, 60, 70, 0, 0, 0, 0, 0, 0, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(3, 0); ihdr.writeUInt32BE(2, 4); ihdr[8] = 8; ihdr[9] = 2;
    const chunk = (t: string, b: Buffer) => { const h = Buffer.alloc(8); h.writeUInt32BE(b.length, 0); h.write(t, 4, 'latin1'); return Buffer.concat([h, b, Buffer.alloc(4)]); };
    const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
    const img = decodePng(png);
    expect(px(img, 2, 1)).toEqual([50, 60, 70]);
  });

  it('draws a solid red box around the region and tints its inside', () => {
    const out = decodePng(annotatePng(solid(400, 300, [255, 255, 255]), { x: 100, y: 100, width: 200, height: 100, shape: 'rect' }));
    const t = Math.max(3, Math.round(300 / 260));
    const border = out.data.filter((_, i) => i % 4 === 1).length; // sanity: same size
    expect(border).toBe(400 * 300);
    // The outline is continuous: every point along the top edge is red.
    for (let x = 100; x <= 300; x += 7) expect(px(out, x, 100 - t * 2), `x=${x}`).toEqual([239, 68, 68]);
    // Centre: faint red wash, not opaque.
    const [r, g] = px(out, 200, 150);
    expect(r).toBeGreaterThan(250);
    expect(g).toBeLessThan(255);
    expect(g).toBeGreaterThan(200);
    // Far outside: untouched.
    expect(px(out, 5, 5)).toEqual([255, 255, 255]);
  });

  it('marks several areas in one screenshot', () => {
    const out = decodePng(annotatePng(solid(400, 300, [255, 255, 255]), [
      { x: 20, y: 20, width: 100, height: 30, shape: 'rect' },
      { x: 20, y: 200, width: 100, height: 30, shape: 'rect' },
    ]));
    const t = 3;
    expect(px(out, 60, 20 - t * 2)).toEqual([239, 68, 68]);
    expect(px(out, 60, 200 - t * 2)).toEqual([239, 68, 68]);
    expect(px(out, 300, 120)).toEqual([255, 255, 255]); // between and beside the boxes: untouched
  });

  it('draws circles for behaviour bugs', () => {
    const out = decodePng(annotatePng(solid(400, 300, [0, 0, 0]), { x: 150, y: 100, width: 100, height: 100, shape: 'circle' }));
    const reds = [...Array(400 * 300).keys()].filter((i) => out.data[i * 4] === 239 && out.data[i * 4 + 1] === 68).length;
    expect(reds).toBeGreaterThan(500);
    expect(px(out, 0, 0)).toEqual([0, 0, 0]);
  });
});
