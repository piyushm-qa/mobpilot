import { deflateSync, inflateSync } from 'node:zlib';
import type { BugRegion } from '@mobpilot/shared';

// Minimal 8-bit RGB/RGBA PNG codec — enough for adb `screencap -p` and
// Playwright screenshots — so bug highlights need no native image library.

interface Rgba { width: number; height: number; data: Buffer }

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function decodePng(png: Buffer): Rgba {
  if (!png.subarray(0, 8).equals(SIGNATURE)) throw new Error('not a PNG');
  let off = 8;
  let width = 0; let height = 0; let colorType = 0;
  const idat: Buffer[] = [];
  while (off < png.length) {
    const len = png.readUInt32BE(off);
    const type = png.toString('latin1', off + 4, off + 8);
    const body = png.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0); height = body.readUInt32BE(4);
      const depth = body[8]; colorType = body[9]!; const interlace = body[12];
      if (depth !== 8 || (colorType !== 2 && colorType !== 6) || interlace !== 0) throw new Error('unsupported PNG format');
    } else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  const bpp = colorType === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  const out = Buffer.alloc(width * height * 4);
  const prev = Buffer.alloc(stride);
  const cur = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const base = y * (stride + 1);
    const filter = raw[base]!;
    for (let i = 0; i < stride; i++) {
      const x = raw[base + 1 + i]!;
      const a = i >= bpp ? cur[i - bpp]! : 0;
      const b = prev[i]!;
      const c = i >= bpp ? prev[i - bpp]! : 0;
      let v: number;
      switch (filter) {
        case 0: v = x; break;
        case 1: v = x + a; break;
        case 2: v = x + b; break;
        case 3: v = x + ((a + b) >> 1); break;
        case 4: {
          const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c);
          v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
          break;
        }
        default: throw new Error('bad PNG filter');
      }
      cur[i] = v & 0xff;
    }
    for (let px = 0; px < width; px++) {
      const o = (y * width + px) * 4;
      out[o] = cur[px * bpp]!; out[o + 1] = cur[px * bpp + 1]!; out[o + 2] = cur[px * bpp + 2]!;
      out[o + 3] = bpp === 4 ? cur[px * bpp + 3]! : 255;
    }
    cur.copy(prev);
  }
  return { width, height, data: out };
}

export function encodePng({ width, height, data }: Rgba): Buffer {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) data.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  const chunk = (type: string, body: Buffer): Buffer => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length, 0);
    head.write(type, 4, 'latin1');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
    return Buffer.concat([head, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}

const RED: [number, number, number] = [239, 68, 68];
const WHITE: [number, number, number] = [255, 255, 255];

/** Clamps a region to the image and pads it so the outline doesn't cover the content. */
export function fitRegion(r: Omit<BugRegion, 'shape'>, width: number, height: number, pad: number): { x0: number; y0: number; x1: number; y1: number } {
  const x0 = Math.max(0, Math.round(r.x - pad));
  const y0 = Math.max(0, Math.round(r.y - pad));
  const x1 = Math.min(width - 1, Math.round(r.x + r.width + pad));
  const y1 = Math.min(height - 1, Math.round(r.y + r.height + pad));
  return { x0, y0, x1: Math.max(x1, x0 + 1), y1: Math.max(y1, y0 + 1) };
}

/**
 * Built-in highlighter (no fonts available here): a solid red box or ellipse with a
 * white halo, readable on any background, and a faint red wash inside, for each
 * region. Labels are drawn by the desktop annotator, which has real text rendering.
 * Returns a new PNG.
 */
export function annotatePng(png: Buffer, regions: BugRegion | BugRegion[]): Buffer {
  const img = decodePng(png);
  for (const region of Array.isArray(regions) ? regions : [regions]) drawRegion(img, region);
  return encodePng(img);
}

function drawRegion(img: Rgba, region: BugRegion): void {
  const { width, height, data } = img;
  const t = Math.max(3, Math.round(Math.min(width, height) / 260));
  const box = fitRegion(region, width, height, t * 2);

  const blend = (x: number, y: number, c: [number, number, number], alpha: number): void => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const o = (y * width + x) * 4;
    data[o] = Math.round(data[o]! * (1 - alpha) + c[0] * alpha);
    data[o + 1] = Math.round(data[o + 1]! * (1 - alpha) + c[1] * alpha);
    data[o + 2] = Math.round(data[o + 2]! * (1 - alpha) + c[2] * alpha);
    data[o + 3] = 255;
  };
  const dot = (cx: number, cy: number, r: number, c: [number, number, number]): void => {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (dx * dx + dy * dy <= r * r) blend(Math.round(cx + dx), Math.round(cy + dy), c, 1);
  };

  // Path as points spaced 1 px apart, then stroke the "on" parts of the dash pattern.
  const pts: [number, number][] = [];
  const cxm = (box.x0 + box.x1) / 2; const cym = (box.y0 + box.y1) / 2;
  if (region.shape === 'circle') {
    const rx = Math.min((box.x1 - box.x0) / 2 * 1.2, Math.max(cxm, width - cxm) - t);
    const ry = Math.min((box.y1 - box.y0) / 2 * 1.2, Math.max(cym, height - cym) - t);
    const steps = Math.ceil(Math.PI * (3 * (rx + ry) - Math.sqrt((3 * rx + ry) * (rx + 3 * ry))));
    for (let i = 0; i < steps; i++) { const a = (i / steps) * Math.PI * 2; pts.push([cxm + rx * Math.cos(a), cym + ry * Math.sin(a)]); }
    for (let y = Math.floor(cym - ry); y <= cym + ry; y++) for (let x = Math.floor(cxm - rx); x <= cxm + rx; x++) {
      if (((x - cxm) / rx) ** 2 + ((y - cym) / ry) ** 2 <= 1) blend(x, y, RED, 0.1);
    }
  } else {
    for (let x = box.x0; x <= box.x1; x++) pts.push([x, box.y0]);
    for (let y = box.y0; y <= box.y1; y++) pts.push([box.x1, y]);
    for (let x = box.x1; x >= box.x0; x--) pts.push([x, box.y1]);
    for (let y = box.y1; y >= box.y0; y--) pts.push([box.x0, y]);
    for (let y = box.y0; y <= box.y1; y++) for (let x = box.x0; x <= box.x1; x++) blend(x, y, RED, 0.1);
  }
  // Solid outline: white halo first, red line on top.
  pts.forEach(([x, y], i) => { if (i % 2 === 0) dot(x, y, Math.ceil(t / 2) + 2, WHITE); });
  pts.forEach(([x, y], i) => { if (i % 2 === 0) dot(x, y, Math.ceil(t / 2), RED); });
}
