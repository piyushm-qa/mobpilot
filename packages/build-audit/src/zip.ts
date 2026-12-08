import { inflateRawSync } from 'node:zlib';

export interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  size: number;
  /** Offset of the entry's data in the archive (after the local header). */
  dataOffset: number;
}

const MAX16 = 0xffff;
const MAX32 = 0xffffffff;

/**
 * Minimal read-only ZIP reader for APKs and IPAs. Reads ZIP64 archives too: a large iOS app can hold more
 * than 65,535 files, and then the real counts and offsets are in the ZIP64 records.
 */
export class Zip {
  readonly entries = new Map<string, ZipEntry>();
  /** Offset of the central directory — the APK Signing Block sits right before it. */
  readonly centralDirOffset: number;

  constructor(readonly buf: Buffer) {
    const eocd = findEocd(buf);
    let count = buf.readUInt16LE(eocd + 10);
    let cdOffset = buf.readUInt32LE(eocd + 16);
    if (count === MAX16 || cdOffset === MAX32) {
      const z = zip64End(buf, eocd);
      if (z && count === MAX16) count = z.count;
      if (z && cdOffset === MAX32) cdOffset = z.cdOffset;
    }
    this.centralDirOffset = cdOffset;
    let p = cdOffset;
    for (let i = 0; i < count && p + 46 <= buf.length; i++) {
      if (buf.readUInt32LE(p) !== 0x02014b50) break;
      const method = buf.readUInt16LE(p + 10);
      let compressedSize = buf.readUInt32LE(p + 20);
      let size = buf.readUInt32LE(p + 24);
      const nameLen = buf.readUInt16LE(p + 28);
      const extraLen = buf.readUInt16LE(p + 30);
      const commentLen = buf.readUInt16LE(p + 32);
      let local = buf.readUInt32LE(p + 42);
      const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
      if (size === MAX32 || compressedSize === MAX32 || local === MAX32) {
        // ZIP64 extended information: a 64-bit value for each saturated field, in this order.
        const x = findExtra(buf, p + 46 + nameLen, extraLen, 0x0001);
        let q = x?.start ?? 0;
        const next = (): number => {
          if (!x || q + 8 > x.end) return NaN;
          q += 8;
          return Number(buf.readBigUInt64LE(q - 8));
        };
        if (size === MAX32) size = next();
        if (compressedSize === MAX32) compressedSize = next();
        if (local === MAX32) local = next();
      }
      if ([size, compressedSize, local].every(Number.isSafeInteger) && local + 30 <= buf.length) {
        const dataOffset = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
        this.entries.set(name, { name, method, compressedSize, size, dataOffset });
      }
      p += 46 + nameLen + extraLen + commentLen;
    }
  }

  names(): string[] {
    return [...this.entries.keys()];
  }

  /**
   * Entry contents; undefined when missing, unreadable, or (with maxBytes) larger than maxBytes once inflated.
   * maxBytes is enforced while inflating, so a small entry that expands enormously (zip bomb) is cut off.
   */
  read(name: string, maxBytes?: number): Buffer | undefined {
    const e = this.entries.get(name);
    if (!e) return undefined;
    const raw = this.buf.subarray(e.dataOffset, e.dataOffset + e.compressedSize);
    if (e.method === 0) return maxBytes !== undefined && raw.length > maxBytes ? undefined : raw;
    if (e.method === 8) {
      try { return inflateRawSync(raw, maxBytes !== undefined ? { maxOutputLength: Math.max(1, maxBytes) } : undefined); } catch { return undefined; }
    }
    return undefined;
  }
}

/** The ZIP64 end record, found through the locator that sits right before the classic end record. */
function zip64End(buf: Buffer, eocd: number): { count: number; cdOffset: number } | undefined {
  const loc = eocd - 20;
  if (loc < 0 || buf.readUInt32LE(loc) !== 0x07064b50) return undefined;
  const at = Number(buf.readBigUInt64LE(loc + 8));
  if (!Number.isSafeInteger(at) || at + 56 > buf.length || buf.readUInt32LE(at) !== 0x06064b50) return undefined;
  const count = Number(buf.readBigUInt64LE(at + 32));
  const cdOffset = Number(buf.readBigUInt64LE(at + 48));
  return Number.isSafeInteger(count) && Number.isSafeInteger(cdOffset) ? { count, cdOffset } : undefined;
}

/** The data of one extra field (by header id) inside a central-directory entry. */
function findExtra(buf: Buffer, start: number, len: number, id: number): { start: number; end: number } | undefined {
  const end = Math.min(start + len, buf.length);
  for (let q = start; q + 4 <= end; q += 4 + buf.readUInt16LE(q + 2)) {
    if (buf.readUInt16LE(q) === id) return { start: q + 4, end: Math.min(q + 4 + buf.readUInt16LE(q + 2), end) };
  }
  return undefined;
}

function findEocd(buf: Buffer): number {
  const min = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) return i;
  }
  throw new Error('Not a ZIP/APK file (end of central directory not found)');
}
