/**
 * Property-list readers for iOS builds: binary plists (bplist00, how Xcode writes Info.plist) and XML plists
 * (entitlements, provisioning profiles, some Info.plist files). The input is untrusted: every offset and length
 * is checked against the buffer, object references are followed at most once (no cycles, no blow-up through
 * shared subtrees), nesting is capped, and dictionaries have no prototype so a "__proto__" key stays plain data.
 */

export type PlistValue = string | number | boolean | Date | Buffer | PlistValue[] | PlistDict | PlistUid | null;
export interface PlistDict { [key: string]: PlistValue }
/** A keyed-archiver object reference (bplist type 0x8). */
export class PlistUid { constructor(readonly uid: number) {} }

const MAX_DEPTH = 64;
const APPLE_EPOCH = 978307200; // 2001-01-01T00:00:00Z in Unix seconds

const corrupt = (why: string) => new Error(`Corrupt binary plist (${why})`);
const newDict = (): PlistDict => Object.create(null) as PlistDict;

export function isDict(v: PlistValue | undefined): v is PlistDict {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && !Buffer.isBuffer(v) && !(v instanceof Date) && !(v instanceof PlistUid);
}

/** Reads a binary or XML plist (UTF-8 or UTF-16 with a BOM). Throws when the data is not a readable plist. */
export function parsePlist(buf: Buffer): PlistValue {
  if (buf.length >= 8 && buf.toString('latin1', 0, 8) === 'bplist00') return parseBplist(buf);
  const text = decodeText(buf);
  if (!/<plist[\s>]|<\?xml/.test(text.slice(0, 4096))) throw new Error('Not a property list (expected bplist00 or XML)');
  return parseXmlPlist(text);
}

/** UTF-8 / UTF-16 text with or without a byte-order mark. */
export function decodeText(buf: Buffer): string {
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.toString('utf16le', 2);
  if (buf[0] === 0xfe && buf[1] === 0xff) {
    const body = Buffer.from(buf.subarray(2, 2 + ((buf.length - 2) & ~1)));
    return body.swap16().toString('utf16le');
  }
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return buf.toString('utf8', 3);
  return buf.toString('utf8');
}

/** Big-endian unsigned integer of 1–8 bytes. Values above 2^53 lose precision, which only matters for bounds checks that then fail. */
function readBE(buf: Buffer, at: number, size: number): number {
  let v = 0;
  for (let i = 0; i < size; i++) v = v * 256 + buf[at + i]!;
  return v;
}

export function parseBplist(buf: Buffer): PlistValue {
  if (buf.length < 8 + 32 + 2 || buf.toString('latin1', 0, 8) !== 'bplist00') throw corrupt('too short or bad header');
  const trailer = buf.length - 32;
  const offSize = buf[trailer + 6]!;
  const refSize = buf[trailer + 7]!;
  const numObjects = readBE(buf, trailer + 8, 8);
  const top = readBE(buf, trailer + 16, 8);
  const tableOff = readBE(buf, trailer + 24, 8);
  if (offSize < 1 || offSize > 8 || refSize < 1 || refSize > 8) throw corrupt('bad integer sizes');
  // Every object takes at least one byte between the header and the offset table.
  if (numObjects < 1 || numObjects > tableOff - 8 || top >= numObjects) throw corrupt('bad object count');
  if (tableOff < 9 || tableOff + numObjects * offSize > trailer) throw corrupt('offset table out of range');

  const end = tableOff; // objects live between the header and the offset table
  const need = (at: number, n: number) => { if (n < 0 || at < 8 || at + n > end) throw corrupt('object out of range'); };
  const memo = new Map<number, PlistValue>();
  const busy = new Set<number>();

  const objectOffset = (i: number): number => {
    const o = readBE(buf, tableOff + i * offSize, offSize);
    if (o < 8 || o >= end) throw corrupt('object offset out of range');
    return o;
  };
  /** Length of a string/data/array/dict: in the marker's low nibble, or a following int object when it is 0xF. */
  const lengthAt = (at: number, info: number): [number, number] => {
    if (info !== 0xf) return [info, at + 1];
    need(at + 1, 1);
    const m = buf[at + 1]!;
    if (m >> 4 !== 0x1 || (m & 0xf) > 3) throw corrupt('bad length');
    const n = 1 << (m & 0xf);
    need(at + 2, n);
    return [readBE(buf, at + 2, n), at + 2 + n];
  };
  const refAt = (at: number): number => {
    const r = readBE(buf, at, refSize);
    if (r >= numObjects) throw corrupt('object reference out of range');
    return r;
  };

  const parse = (i: number, depth: number): PlistValue => {
    if (memo.has(i)) return memo.get(i)!;
    // A reference back into the current path (a cycle) or nesting beyond the cap reads as null.
    if (busy.has(i) || depth > MAX_DEPTH) return null;
    busy.add(i);
    let v: PlistValue;
    try { v = parseObject(objectOffset(i), depth); } finally { busy.delete(i); }
    memo.set(i, v);
    return v;
  };

  const parseObject = (at: number, depth: number): PlistValue => {
    need(at, 1);
    const marker = buf[at]!;
    const type = marker >> 4;
    const info = marker & 0xf;
    switch (type) {
      case 0x0:
        return info === 0x8 ? false : info === 0x9 ? true : null;
      case 0x1: {
        if (info > 4) throw corrupt('bad integer');
        const n = 1 << info;
        need(at + 1, n);
        if (n <= 4) return readBE(buf, at + 1, n);
        if (n === 8) return Number(buf.readBigInt64BE(at + 1));
        return Number(buf.readBigUInt64BE(at + 9)); // 128-bit: keep the low 64 bits
      }
      case 0x2: {
        if (info === 2) { need(at + 1, 4); return buf.readFloatBE(at + 1); }
        if (info === 3) { need(at + 1, 8); return buf.readDoubleBE(at + 1); }
        throw corrupt('bad real');
      }
      case 0x3: {
        if (info !== 3) throw corrupt('bad date');
        need(at + 1, 8);
        return new Date((APPLE_EPOCH + buf.readDoubleBE(at + 1)) * 1000);
      }
      case 0x4: {
        const [len, start] = lengthAt(at, info);
        need(start, len);
        return Buffer.from(buf.subarray(start, start + len));
      }
      case 0x5: {
        const [len, start] = lengthAt(at, info);
        need(start, len);
        return buf.toString('latin1', start, start + len);
      }
      case 0x6: {
        const [len, start] = lengthAt(at, info);
        need(start, len * 2);
        return Buffer.from(buf.subarray(start, start + len * 2)).swap16().toString('utf16le');
      }
      case 0x7: {
        const [len, start] = lengthAt(at, info);
        need(start, len);
        return buf.toString('utf8', start, start + len);
      }
      case 0x8: {
        need(at + 1, info + 1);
        return new PlistUid(readBE(buf, at + 1, Math.min(info + 1, 8)));
      }
      case 0xa:
      case 0xb:
      case 0xc: {
        const [len, start] = lengthAt(at, info);
        need(start, len * refSize);
        const out: PlistValue[] = [];
        for (let k = 0; k < len; k++) out.push(parse(refAt(start + k * refSize), depth + 1));
        return out;
      }
      case 0xd: {
        const [len, start] = lengthAt(at, info);
        need(start, len * 2 * refSize);
        const out = newDict();
        for (let k = 0; k < len; k++) {
          const key = parse(refAt(start + k * refSize), depth + 1);
          // Keys are strings in practice; numbers/booleans are kept as text, anything else is skipped.
          if (typeof key !== 'string' && typeof key !== 'number' && typeof key !== 'boolean') continue;
          out[String(key)] = parse(refAt(start + (len + k) * refSize), depth + 1);
        }
        return out;
      }
      default:
        return null;
    }
  };

  return parse(top, 0);
}

const ENTITY = /<!\[CDATA\[([\s\S]*?)\]\]>|&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|lt|gt|amp|quot|apos);/g;
const NAMED: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
/** `s` comes from leafText, which has checked that every CDATA section in it is closed, so the lazy match stays inside one section. */
function decodeEntities(s: string): string {
  return s.replace(ENTITY, (_m, cdata: string | undefined, ent: string | undefined) => {
    if (cdata !== undefined) return cdata;
    const e = ent!;
    if (e[0] !== '#') return NAMED[e]!;
    const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '�';
  });
}

interface Tag { name: string; close: boolean; empty: boolean }
/** "/" and the element name right after "<". One greedy class, so a long name cannot make it backtrack. */
const TAG_NAME = /(\/?)([A-Za-z_][\w:.-]*)/y;

/**
 * Reads an XML property list. Only the plist vocabulary is understood; anything else is an error.
 * The reader only moves forward and never searches the same text twice, so hostile input costs linear time.
 */
export function parseXmlPlist(text: string): PlistValue {
  let pos = 0;
  const fail = (why: string): never => { throw new Error(`Malformed XML plist (${why})`); };

  /** Next element tag, skipping text, the XML declaration, comments and the DOCTYPE. */
  const nextTag = (): Tag | null => {
    for (;;) {
      const lt = text.indexOf('<', pos);
      if (lt < 0) return null;
      if (text.startsWith('<?', lt)) { const e = text.indexOf('?>', lt + 2); if (e < 0) return null; pos = e + 2; continue; }
      if (text.startsWith('<!--', lt)) { const e = text.indexOf('-->', lt + 4); if (e < 0) return null; pos = e + 3; continue; }
      if (text.startsWith('<!', lt)) { const e = text.indexOf('>', lt + 2); if (e < 0) return null; pos = e + 1; continue; }
      // The tag ends at the first ">" (as before); the name is read with a sticky regex that cannot backtrack.
      const gt = text.indexOf('>', lt + 1);
      if (gt < 0) return fail('bad tag');
      TAG_NAME.lastIndex = lt + 1;
      const m = TAG_NAME.exec(text);
      if (!m) return fail('bad tag');
      pos = gt + 1;
      return { name: m[2]!, close: m[1] === '/', empty: text.charCodeAt(gt - 1) === 0x2f };
    }
  };

  // Position of the next "<![CDATA[" at or after the last place searched (-1: none left, -2: not searched yet).
  // `pos` only moves forward, so the answer stays valid until the reader passes it.
  let cdataAt = -2;
  const nextCdata = (from: number): number => {
    if (cdataAt === -1 || cdataAt >= from) return cdataAt;
    cdataAt = text.indexOf('<![CDATA[', from);
    return cdataAt;
  };
  /** Raw content up to the matching close tag of a leaf element (key, string, integer…). */
  const leafText = (name: string): string => {
    const close = `</${name}>`;
    let at = pos;
    let e = text.indexOf(close, at);
    // CDATA may contain "</string>"; skip over CDATA sections while looking for the close tag.
    for (;;) {
      if (e < 0) return fail(`unterminated <${name}>`);
      const cd = nextCdata(at);
      if (cd < 0 || cd > e) break;
      const cdEnd = text.indexOf(']]>', cd + 9);
      if (cdEnd < 0) return fail('unterminated CDATA');
      at = cdEnd + 3;
      // The close tag found earlier is still the first one after `at`, unless it was inside the CDATA section.
      if (e < at) e = text.indexOf(close, at);
    }
    const raw = text.slice(pos, e);
    pos = e + close.length;
    return decodeEntities(raw);
  };

  const value = (tag: Tag, depth: number): PlistValue => {
    if (depth > MAX_DEPTH) fail('nested too deeply');
    if (tag.close) fail(`unexpected </${tag.name}>`);
    switch (tag.name) {
      case 'true': if (!tag.empty) leafText('true'); return true;
      case 'false': if (!tag.empty) leafText('false'); return false;
      case 'string': return tag.empty ? '' : leafText('string');
      case 'key': return tag.empty ? '' : leafText('key');
      case 'integer': { const n = tag.empty ? NaN : Number(leafText('integer').trim()); return Number.isFinite(n) ? n : 0; }
      case 'real': { const n = tag.empty ? NaN : Number(leafText('real').trim()); return Number.isFinite(n) ? n : 0; }
      case 'date': return tag.empty ? null : new Date(leafText('date').trim());
      case 'data': return tag.empty ? Buffer.alloc(0) : Buffer.from(leafText('data').replace(/\s+/g, ''), 'base64');
      case 'array': {
        const out: PlistValue[] = [];
        if (tag.empty) return out;
        for (;;) {
          const t = nextTag() ?? fail('unterminated <array>');
          if (t.close && t.name === 'array') return out;
          out.push(value(t, depth + 1));
        }
      }
      case 'dict': {
        const out = newDict();
        if (tag.empty) return out;
        for (;;) {
          const t = nextTag() ?? fail('unterminated <dict>');
          if (t.close && t.name === 'dict') return out;
          if (t.name !== 'key' || t.close) fail(`expected <key>, got <${t.name}>`);
          const key = t.empty ? '' : leafText('key');
          const v = nextTag() ?? fail('dict key without a value');
          out[key] = value(v, depth + 1);
        }
      }
      default:
        return fail(`unknown element <${tag.name}>`);
    }
  };

  let first = nextTag();
  if (first?.name === 'plist' && !first.close) {
    if (first.empty) return null;
    first = nextTag();
    if (!first || (first.close && first.name === 'plist')) return null;
  }
  if (!first) fail('no value');
  return value(first!, 0);
}

/** The XML plist inside a CMS-signed file such as embedded.mobileprovision. */
export function extractEmbeddedPlist(buf: Buffer): PlistValue | undefined {
  const start = buf.indexOf('<?xml');
  if (start < 0) return undefined;
  const end = buf.indexOf('</plist>', start);
  if (end < 0) return undefined;
  return parseXmlPlist(buf.toString('utf8', start, end + 8));
}

/** Every string value in a plist (keys excluded), each shared subtree visited once, up to `limit` strings. */
export function plistStrings(v: PlistValue, limit = 100_000): string[] {
  const out: string[] = [];
  const seen = new Set<object>();
  const walk = (x: PlistValue, depth: number) => {
    if (out.length >= limit || depth > MAX_DEPTH) return;
    if (typeof x === 'string') { out.push(x); return; }
    if (x === null || typeof x !== 'object' || Buffer.isBuffer(x) || x instanceof Date || x instanceof PlistUid) return;
    if (seen.has(x)) return;
    seen.add(x);
    if (Array.isArray(x)) for (const y of x) walk(y, depth + 1);
    else for (const k of Object.keys(x)) walk(x[k]!, depth + 1);
  };
  walk(v, 0);
  return out;
}

/** Plist helpers: values come from untrusted files, so every accessor checks the type. */
export const str = (v: PlistValue | undefined): string | undefined => (typeof v === 'string' ? v : undefined);
export const yes = (v: PlistValue | undefined): boolean => v === true || v === 1 || (typeof v === 'string' && /^(yes|true|1)$/i.test(v.trim()));
export const strings = (v: PlistValue | undefined): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
export const dict = (v: PlistValue | undefined): PlistDict | undefined => (isDict(v) ? v : undefined);
