/**
 * Mach-O reader for iOS executables: architectures, FairPlay encryption (LC_ENCRYPTION_INFO), linked dylibs,
 * the entitlements inside the embedded code signature, and where the C-string sections are.
 * The input is untrusted: every offset is checked against the buffer and every loop has a fixed cap.
 */

export interface MachOInfo {
  /** e.g. ['arm64']: every slice of a universal (fat) binary, or the single thin architecture. */
  archs: string[];
  /** true: a slice has LC_ENCRYPTION_INFO with cryptid ≠ 0 (App Store / TestFlight). false: readable. null: no slice could be read. */
  encrypted: boolean | null;
  /** Entitlements XML plist from the code signature (first slice that has one). */
  entitlements?: string;
  /** Linked dylibs and frameworks (LC_LOAD_DYLIB and variants) of the preferred (arm64) slice. */
  dylibs: string[];
  /** [offset, size] in the buffer of the __TEXT string sections (__cstring …) of the preferred slice. */
  stringRanges: [number, number][];
}

const FAT_MAGIC = 0xcafebabe;
const FAT_MAGIC_64 = 0xcafebabf;
const MH_MAGIC = 0xfeedface;
const MH_MAGIC_64 = 0xfeedfacf;
const LC_SEGMENT_64 = 0x19;
const LC_CODE_SIGNATURE = 0x1d;
const LC_ENCRYPTION_INFO = 0x21;
const LC_ENCRYPTION_INFO_64 = 0x2c;
/** LC_LOAD_DYLIB, LC_LOAD_WEAK_DYLIB, LC_REEXPORT_DYLIB, LC_LAZY_LOAD_DYLIB, LC_LOAD_UPWARD_DYLIB */
const DYLIB_CMDS = new Set([0xc, 0x80000018, 0x8000001f, 0x20, 0x80000023]);
const CSMAGIC_EMBEDDED_SIGNATURE = 0xfade0cc0;
const CSMAGIC_EMBEDDED_ENTITLEMENTS = 0xfade7171;
const STRING_SECTIONS = new Set(['__cstring', '__objc_classname', '__oslogstring']);
const MAX_ARCHS = 16;
const MAX_CMDS = 4096;
const MAX_SECTIONS = 256;
const MAX_BLOBS = 64;
const MAX_DYLIBS = 1024;
/** Install names are paths (PATH_MAX is 1024 on Apple platforms); longer ones are cut so later string work stays small. */
const MAX_DYLIB_NAME = 4096;
const MAX_ENTITLEMENTS = 1024 * 1024;
const DEFAULT_SCAN = 40 * 1024 * 1024;

interface Slice { arch: string; encrypted: boolean; entitlements?: string; dylibs: string[]; stringRanges: [number, number][] }

export function archName(cputype: number, cpusubtype: number): string {
  const sub = cpusubtype & 0x00ffffff;
  switch (cputype) {
    case 0x0100000c: return sub === 2 ? 'arm64e' : 'arm64';
    case 0x0200000c: return 'arm64_32';
    case 0x01000007: return 'x86_64';
    case 12: return sub === 11 ? 'armv7s' : sub === 12 ? 'armv7k' : sub === 9 ? 'armv7' : 'arm';
    case 7: return 'i386';
    default: return `cpu-${(cputype >>> 0).toString(16)}`;
  }
}

/** Reads a thin or universal Mach-O. Returns null when the data is not one. */
export function readMachO(buf: Buffer): MachOInfo | null {
  if (buf.length < 8) return null;
  const magic = buf.readUInt32BE(0);
  if (magic === FAT_MAGIC || magic === FAT_MAGIC_64) {
    const is64 = magic === FAT_MAGIC_64;
    const n = buf.readUInt32BE(4);
    // Java class files share 0xcafebabe; there this field is the class version (≥ 45), so a small cap tells them apart.
    if (n === 0 || n > MAX_ARCHS) return null;
    const entry = is64 ? 32 : 20;
    const archs: string[] = [];
    const slices: Slice[] = [];
    for (let i = 0; i < n; i++) {
      const h = 8 + i * entry;
      if (h + entry > buf.length) break;
      archs.push(archName(buf.readInt32BE(h), buf.readInt32BE(h + 4)));
      const off = is64 ? Number(buf.readBigUInt64BE(h + 8)) : buf.readUInt32BE(h + 8);
      const size = is64 ? Number(buf.readBigUInt64BE(h + 16)) : buf.readUInt32BE(h + 12);
      if (off >= 8 && size >= 28 && off + size <= buf.length) {
        const s = readThin(buf, off, off + size);
        if (s) slices.push(s);
      }
    }
    return archs.length ? merge(archs, slices) : null;
  }
  const s = readThin(buf, 0, buf.length);
  return s ? merge([s.arch], [s]) : null;
}

function merge(archs: string[], slices: Slice[]): MachOInfo {
  const preferred = slices.find((s) => s.arch === 'arm64') ?? slices.find((s) => s.arch === 'arm64e') ?? slices[0];
  const info: MachOInfo = {
    archs,
    encrypted: slices.length ? slices.some((s) => s.encrypted) : null,
    dylibs: preferred?.dylibs ?? [],
    stringRanges: preferred?.stringRanges ?? [],
  };
  const entitlements = slices.find((s) => s.entitlements !== undefined)?.entitlements;
  if (entitlements !== undefined) info.entitlements = entitlements;
  return info;
}

function cstr(buf: Buffer, at: number, max: number): string {
  const raw = buf.subarray(at, at + max);
  const z = raw.indexOf(0);
  return raw.toString('latin1', 0, z < 0 ? raw.length : z);
}

/** One architecture, at [base, end) of the buffer. Offsets inside a slice are relative to its start. */
function readThin(buf: Buffer, base: number, end: number): Slice | null {
  if (end - base < 28) return null;
  const magic = buf.readUInt32LE(base);
  if (magic !== MH_MAGIC_64 && magic !== MH_MAGIC) return null;
  const headerSize = magic === MH_MAGIC_64 ? 32 : 28;
  if (end - base < headerSize) return null;
  const slice: Slice = { arch: archName(buf.readInt32LE(base + 4), buf.readInt32LE(base + 8)), encrypted: false, dylibs: [], stringRanges: [] };
  const ncmds = buf.readUInt32LE(base + 16);
  const cmdsEnd = Math.min(end, base + headerSize + buf.readUInt32LE(base + 20));
  let p = base + headerSize;
  for (let i = 0; i < ncmds && i < MAX_CMDS && p + 8 <= cmdsEnd; i++) {
    const cmd = buf.readUInt32LE(p);
    const size = buf.readUInt32LE(p + 4);
    if (size < 8 || p + size > cmdsEnd) break;
    if ((cmd === LC_ENCRYPTION_INFO || cmd === LC_ENCRYPTION_INFO_64) && size >= 20) {
      if (buf.readUInt32LE(p + 16) !== 0) slice.encrypted = true;
    } else if (cmd === LC_CODE_SIGNATURE && size >= 16) {
      const start = base + buf.readUInt32LE(p + 8);
      slice.entitlements ??= signatureEntitlements(buf, start, Math.min(end, start + buf.readUInt32LE(p + 12)));
    } else if (DYLIB_CMDS.has(cmd) && size >= 24) {
      const nameOff = buf.readUInt32LE(p + 8);
      if (nameOff >= 24 && nameOff < size && slice.dylibs.length < MAX_DYLIBS) slice.dylibs.push(cstr(buf, p + nameOff, Math.min(size - nameOff, MAX_DYLIB_NAME)));
    } else if (cmd === LC_SEGMENT_64 && size >= 72) {
      const nsects = buf.readUInt32LE(p + 64);
      for (let j = 0; j < nsects && j < MAX_SECTIONS; j++) {
        const sp = p + 72 + j * 80;
        if (sp + 80 > p + size) break;
        if (cstr(buf, sp + 16, 16) !== '__TEXT' || !STRING_SECTIONS.has(cstr(buf, sp, 16))) continue;
        const from = base + buf.readUInt32LE(sp + 48);
        const to = Math.min(end, from + Number(buf.readBigUInt64LE(sp + 40)));
        if (from > base && from < to) slice.stringRanges.push([from, to - from]);
      }
    }
    p += size;
  }
  return slice;
}

/** The entitlements XML from an embedded code signature SuperBlob at [start, end). */
function signatureEntitlements(buf: Buffer, start: number, end: number): string | undefined {
  if (start < 0 || start + 12 > end || end > buf.length) return undefined;
  if (buf.readUInt32BE(start) !== CSMAGIC_EMBEDDED_SIGNATURE) return undefined;
  const superEnd = Math.min(end, start + buf.readUInt32BE(start + 4));
  const count = Math.min(buf.readUInt32BE(start + 8), MAX_BLOBS);
  for (let k = 0; k < count; k++) {
    const idx = start + 12 + k * 8;
    if (idx + 8 > superEnd) break;
    const blob = start + buf.readUInt32BE(idx + 4);
    if (blob + 8 > superEnd || buf.readUInt32BE(blob) !== CSMAGIC_EMBEDDED_ENTITLEMENTS) continue;
    const len = buf.readUInt32BE(blob + 4);
    if (len < 8 || len > MAX_ENTITLEMENTS || blob + len > superEnd) continue;
    return buf.toString('utf8', blob + 8, blob + len);
  }
  return undefined;
}

/**
 * Printable ASCII runs (≥ minLen characters) in the given [offset, size] ranges, or in the whole buffer when no
 * range is given. At most maxBytes are scanned in total.
 */
export function printableStrings(buf: Buffer, ranges?: [number, number][], minLen = 6, maxBytes = DEFAULT_SCAN): string[] {
  const out: string[] = [];
  let budget = maxBytes;
  const list: [number, number][] = ranges?.length ? ranges : [[0, buf.length]];
  for (const [off, size] of list) {
    if (budget <= 0) break;
    const from = Math.max(0, off);
    const to = Math.min(buf.length, from + Math.min(size, budget));
    if (from >= to) continue;
    budget -= to - from;
    let start = -1;
    for (let i = from; i < to; i++) {
      const c = buf[i]!;
      if ((c >= 0x20 && c < 0x7f) || c === 0x09) {
        if (start < 0) start = i;
      } else {
        if (start >= 0 && i - start >= minLen) out.push(buf.toString('latin1', start, i));
        start = -1;
      }
    }
    if (start >= 0 && to - start >= minLen) out.push(buf.toString('latin1', start, to));
  }
  return out;
}
