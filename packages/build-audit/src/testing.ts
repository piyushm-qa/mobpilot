/**
 * Builds small synthetic APKs for tests: a binary AndroidManifest.xml, a
 * classes.dex with the given strings/types and optional files, in a stored ZIP.
 */
import { deflateRawSync } from 'node:zlib';

export interface FakeElement { tag: string; attrs?: Record<string, string | number | boolean>; children?: FakeElement[] }

function u16(n: number) { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; }
function u32(n: number) { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; }
function u64(n: number) { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; }

export function encodeAxml(root: FakeElement): Buffer {
  const strings: string[] = [];
  const idx = (s: string) => { let i = strings.indexOf(s); if (i < 0) { i = strings.length; strings.push(s); } return i; };
  const ANDROID_NS = 'http://schemas.android.com/apk/res/android';
  idx(ANDROID_NS);
  const chunks: Buffer[] = [];
  const walk = (e: FakeElement) => {
    const attrs = Object.entries(e.attrs ?? {});
    const body: Buffer[] = [u32(0xffffffff), u32(idx(e.tag)), u16(20), u16(20), u16(attrs.length), u16(0), u16(0), u16(0)];
    for (const [k, v] of attrs) {
      let type = 0x03; let data = 0; let raw = 0xffffffff;
      if (typeof v === 'boolean') { type = 0x12; data = v ? 0xffffffff : 0; } else if (typeof v === 'number') { type = 0x10; data = v; } else { raw = idx(v); data = raw; }
      body.push(u32(idx(ANDROID_NS)), u32(idx(k)), u32(raw), u16(8), Buffer.from([0, type]), u32(data));
    }
    const b = Buffer.concat(body);
    chunks.push(Buffer.concat([u16(0x0102), u16(16), u32(16 + b.length), u32(1), u32(0xffffffff), b]));
    (e.children ?? []).forEach(walk);
    const end = Buffer.concat([u32(0xffffffff), u32(idx(e.tag))]);
    chunks.push(Buffer.concat([u16(0x0103), u16(16), u32(16 + end.length), u32(1), u32(0xffffffff), end]));
  };
  walk(root);
  // String pool (UTF-16)
  const data: Buffer[] = []; const offsets: number[] = []; let off = 0;
  for (const s of strings) { const b = Buffer.concat([u16(s.length), Buffer.from(s, 'utf16le'), u16(0)]); offsets.push(off); off += b.length; data.push(b); }
  let pad = Buffer.concat(data); if (pad.length % 4) pad = Buffer.concat([pad, Buffer.alloc(4 - (pad.length % 4))]);
  const header = 28; const stringsStart = header + offsets.length * 4;
  const pool = Buffer.concat([u16(0x0001), u16(header), u32(stringsStart + pad.length), u32(strings.length), u32(0), u32(0), u32(stringsStart), u32(0), ...offsets.map(u32), pad]);
  const bodyAll = Buffer.concat([pool, ...chunks]);
  return Buffer.concat([u16(0x0003), u16(8), u32(8 + bodyAll.length), bodyAll]);
}

export function encodeDex(strings: string[]): Buffer {
  const sorted = [...new Set(strings)];
  const header = Buffer.alloc(0x70);
  header.write('dex\n035\0', 0, 'latin1');
  const idsOff = 0x70;
  const typesList = sorted.map((s, i) => (s.startsWith('L') && s.endsWith(';') ? i : -1)).filter((i) => i >= 0);
  const typesOff = idsOff + sorted.length * 4;
  let dataOff = typesOff + typesList.length * 4;
  const ids: Buffer[] = []; const data: Buffer[] = [];
  for (const s of sorted) {
    const b = Buffer.concat([Buffer.from([Math.min(s.length, 127)]), Buffer.from(s, 'utf8'), Buffer.from([0])]);
    ids.push(u32(dataOff)); data.push(b); dataOff += b.length;
  }
  header.writeUInt32LE(sorted.length, 0x38); header.writeUInt32LE(idsOff, 0x3c);
  header.writeUInt32LE(typesList.length, 0x40); header.writeUInt32LE(typesOff, 0x44);
  return Buffer.concat([header, ...ids, ...typesList.map(u32), ...data]);
}

/** A minimal 64-bit ELF with one PT_LOAD segment of the given alignment. */
export function encodeElf(align: number): Buffer {
  const b = Buffer.alloc(64 + 56);
  b.writeUInt32BE(0x7f454c46, 0); b[4] = 2; b[5] = 1;
  b.writeBigUInt64LE(64n, 0x20); b.writeUInt16LE(56, 0x36); b.writeUInt16LE(1, 0x38);
  b.writeUInt32LE(1, 64); b.writeBigUInt64LE(BigInt(align), 64 + 0x30);
  return b;
}

/** zip64: write every size, offset and count in ZIP64 form, the way a large IPA is written. */
export function zip(files: Record<string, Buffer | string>, opts: { deflate?: boolean; zip64?: boolean } = {}): Buffer {
  const locals: Buffer[] = []; const central: Buffer[] = []; let off = 0;
  const z64 = !!opts.zip64; const MAX = 0xffffffff;
  for (const [name, content] of Object.entries(files)) {
    const raw = Buffer.isBuffer(content) ? content : Buffer.from(content);
    const method = opts.deflate && !name.endsWith('.so') ? 8 : 0;
    const data = method === 8 ? deflateRawSync(raw) : raw;
    const n = Buffer.from(name);
    const local = Buffer.concat([u32(0x04034b50), u16(20), u16(0), u16(method), u32(0), u32(0), u32(data.length), u32(raw.length), u16(n.length), u16(0), n]);
    const extra = z64 ? Buffer.concat([u16(0x0001), u16(24), u64(raw.length), u64(data.length), u64(off)]) : Buffer.alloc(0);
    central.push(Buffer.concat([u32(0x02014b50), u16(z64 ? 45 : 20), u16(z64 ? 45 : 20), u16(0), u16(method), u32(0), u32(0), u32(z64 ? MAX : data.length), u32(z64 ? MAX : raw.length), u16(n.length), u16(extra.length), u16(0), u16(0), u16(0), u32(0), u32(z64 ? MAX : off), n, extra]));
    locals.push(local, data); off += local.length + data.length;
  }
  const cd = Buffer.concat(central);
  if (!z64) {
    const eocd = Buffer.concat([u32(0x06054b50), u16(0), u16(0), u16(central.length), u16(central.length), u32(cd.length), u32(off), u16(0)]);
    return Buffer.concat([...locals, cd, eocd]);
  }
  const end64 = Buffer.concat([u32(0x06064b50), u64(44), u16(45), u16(45), u32(0), u32(0), u64(central.length), u64(central.length), u64(cd.length), u64(off)]);
  const locator = Buffer.concat([u32(0x07064b50), u32(0), u64(off + cd.length), u32(1)]);
  const eocd = Buffer.concat([u32(0x06054b50), u16(0), u16(0), u16(0xffff), u16(0xffff), u32(MAX), u32(MAX), u16(0)]);
  return Buffer.concat([...locals, cd, end64, locator, eocd]);
}

/** An APK with deliberate problems, used by the audit tests. */
export function riskyApk(): Buffer {
  const manifest = encodeAxml({
    tag: 'manifest', attrs: { package: 'com.acme.shop', versionCode: 42, versionName: '1.2.0' },
    children: [
      { tag: 'uses-sdk', attrs: { minSdkVersion: 24, targetSdkVersion: 34 } },
      ...['android.permission.INTERNET', 'android.permission.CAMERA', 'android.permission.READ_SMS', 'android.permission.READ_CONTACTS', 'com.google.android.gms.permission.AD_ID']
        .map((name) => ({ tag: 'uses-permission', attrs: { name } })),
      { tag: 'application', attrs: { debuggable: true, usesCleartextTraffic: true }, children: [
        { tag: 'activity', attrs: { name: '.MainActivity', exported: true }, children: [{ tag: 'intent-filter', children: [
          { tag: 'action', attrs: { name: 'android.intent.action.MAIN' } }, { tag: 'category', attrs: { name: 'android.intent.category.LAUNCHER' } }] }] },
        { tag: 'provider', attrs: { name: '.data.OrdersProvider', exported: true, authorities: 'com.acme.shop.orders' } },
      ] },
    ],
  });
  const dex = encodeDex([
    'Landroid/hardware/camera2/CameraManager;', 'Landroid/provider/Telephony;', 'Lcom/appsflyer/AppsFlyerLib;', 'Lcom/razorpay/Checkout;',
    'Lcom/facebook/login/LoginManager;', 'Lokhttp3/OkHttpClient;',
    'https://api.acme.com/v1/orders', 'http://staging.acme.com/api', 'https://api.appsflyer.com/install',
    // Fake credentials, assembled at runtime so secret scanners don't flag this file.
    'api/v1/users/{id}', ['sk', 'live', 'abcdefghijklmnopqrstuvwx1234'].join('_'), `AIza${'SyA1234567890abcdefghijklmnopqrstuv'}`,
  ]);
  return zip({ 'AndroidManifest.xml': manifest, 'classes.dex': dex, 'lib/arm64-v8a/libnative.so': encodeElf(4096), 'META-INF/CERT.RSA': 'CN=Android Debug' });
}

// ─── iOS (IPA) fixtures ────────────────────────────────────────────────────

export type PlistIn = string | number | boolean | Date | Buffer | PlistIn[] | { [key: string]: PlistIn };

function beN(n: number, size: number): Buffer {
  const b = Buffer.alloc(size);
  if (size <= 6) b.writeUIntBE(n, 0, size); else b.writeBigUInt64BE(BigInt(n), size - 8);
  return b;
}

/** A binary plist from already-encoded objects (object 0 first). Lets tests build broken or cyclic plists. */
export function bplistRaw(objects: Buffer[], top = 0, refSize = 2): Buffer {
  const offsets: number[] = []; let off = 8;
  for (const o of objects) { offsets.push(off); off += o.length; }
  const offSize = off < 0x100 ? 1 : off < 0x10000 ? 2 : 4;
  const trailer = Buffer.alloc(32);
  trailer[6] = offSize; trailer[7] = refSize;
  trailer.writeBigUInt64BE(BigInt(objects.length), 8);
  trailer.writeBigUInt64BE(BigInt(top), 16);
  trailer.writeBigUInt64BE(BigInt(off), 24);
  return Buffer.concat([Buffer.from('bplist00', 'latin1'), ...objects, ...offsets.map((o) => beN(o, offSize)), trailer]);
}

/** Encodes a value as a binary plist (bplist00), the format Xcode writes Info.plist in. */
export function encodeBplist(value: PlistIn): Buffer {
  const objects: Buffer[] = [];
  const REF = 2;
  const int = (n: number): Buffer => {
    if (n >= 0 && n < 0x100) return Buffer.from([0x10, n]);
    if (n >= 0 && n < 0x10000) return Buffer.concat([Buffer.from([0x11]), beN(n, 2)]);
    if (n >= 0 && n < 0x100000000) return Buffer.concat([Buffer.from([0x12]), beN(n, 4)]);
    const b = Buffer.alloc(9); b[0] = 0x13; b.writeBigInt64BE(BigInt(n), 1); return b;
  };
  const head = (type: number, n: number) => (n < 15 ? Buffer.from([(type << 4) | n]) : Buffer.concat([Buffer.from([(type << 4) | 0xf]), int(n)]));
  const add = (v: PlistIn): number => {
    const i = objects.length;
    objects.push(Buffer.alloc(0));
    let o: Buffer;
    if (typeof v === 'boolean') o = Buffer.from([v ? 0x09 : 0x08]);
    else if (typeof v === 'number' && Number.isInteger(v)) o = int(v);
    else if (typeof v === 'number') { o = Buffer.alloc(9); o[0] = 0x23; o.writeDoubleBE(v, 1); }
    else if (v instanceof Date) { o = Buffer.alloc(9); o[0] = 0x33; o.writeDoubleBE(v.getTime() / 1000 - 978307200, 1); }
    else if (Buffer.isBuffer(v)) o = Buffer.concat([head(4, v.length), v]);
    else if (typeof v === 'string') {
      o = /^[\x00-\x7f]*$/.test(v) ? Buffer.concat([head(5, v.length), Buffer.from(v, 'latin1')])
        : Buffer.concat([head(6, v.length), Buffer.from(v, 'utf16le').swap16()]);
    } else if (Array.isArray(v)) {
      const refs = v.map(add);
      o = Buffer.concat([head(0xa, refs.length), ...refs.map((r) => beN(r, REF))]);
    } else {
      const entries = Object.entries(v);
      const keys = entries.map(([k]) => add(k));
      const vals = entries.map(([, x]) => add(x));
      o = Buffer.concat([head(0xd, entries.length), ...keys.map((r) => beN(r, REF)), ...vals.map((r) => beN(r, REF))]);
    }
    objects[i] = o;
    return i;
  };
  add(value);
  return bplistRaw(objects, 0, REF);
}

const xmlEsc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function xmlValue(v: PlistIn, pad: string): string {
  if (typeof v === 'boolean') return `${pad}<${v}/>`;
  if (typeof v === 'number') return Number.isInteger(v) ? `${pad}<integer>${v}</integer>` : `${pad}<real>${v}</real>`;
  if (v instanceof Date) return `${pad}<date>${v.toISOString().replace(/\.\d{3}Z$/, 'Z')}</date>`;
  if (Buffer.isBuffer(v)) return `${pad}<data>${v.toString('base64')}</data>`;
  if (typeof v === 'string') return v ? `${pad}<string>${xmlEsc(v)}</string>` : `${pad}<string/>`;
  if (Array.isArray(v)) return v.length ? `${pad}<array>\n${v.map((x) => xmlValue(x, `${pad}\t`)).join('\n')}\n${pad}</array>` : `${pad}<array/>`;
  const entries = Object.entries(v);
  if (!entries.length) return `${pad}<dict/>`;
  return `${pad}<dict>\n${entries.map(([k, x]) => `${pad}\t<key>${xmlEsc(k)}</key>\n${xmlValue(x, `${pad}\t`)}`).join('\n')}\n${pad}</dict>`;
}

/** Encodes a value as an XML plist, as found in entitlements, provisioning profiles and some Info.plist files. */
export function encodeXmlPlist(value: PlistIn): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n${xmlValue(value, '')}\n</plist>\n`;
}

/** A stand-in embedded.mobileprovision: the XML plist wrapped in CMS-like DER bytes. */
export function fakeMobileprovision(profile: PlistIn): Buffer {
  return Buffer.concat([
    Buffer.from([0x30, 0x80, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x07, 0x02, 0xa0, 0x80, 0x30, 0x80, 0x02, 0x01, 0x01, 0x31, 0x0b, 0x30, 0x09, 0x00]),
    Buffer.from(encodeXmlPlist(profile), 'utf8'),
    Buffer.from([0x00, 0x00, 0xa0, 0x82, 0x0b, 0x42, 0x30, 0x82, 0x04, 0x44, 0xff, 0xfe]),
  ]);
}

export interface FakeMachO {
  cpu?: 'arm64' | 'arm64e' | 'x86_64';
  /** cryptid of LC_ENCRYPTION_INFO_64 (App Store / TestFlight binaries are encrypted). */
  encrypted?: boolean;
  /** Leave out LC_ENCRYPTION_INFO_64 entirely (simulator builds). */
  noEncryptionInfo?: boolean;
  /** Signed entitlements, embedded in the code signature. */
  entitlements?: Record<string, PlistIn>;
  /** C strings placed in __TEXT,__cstring. */
  strings?: string[];
  /** LC_LOAD_DYLIB paths. */
  dylibs?: string[];
}

const CPU = { arm64: [0x0100000c, 0], arm64e: [0x0100000c, 2], x86_64: [0x01000007, 3] } as const;
const fixed = (s: string, n: number) => { const b = Buffer.alloc(n); b.write(s, 'latin1'); return b; };

/** A minimal thin 64-bit Mach-O executable: __TEXT,__cstring, LC_ENCRYPTION_INFO_64, dylibs, and a code signature with entitlements. */
export function encodeMachO(o: FakeMachO = {}): Buffer {
  const [cputype, cpusubtype] = CPU[o.cpu ?? 'arm64'];
  const cstr = Buffer.from(`${(o.strings ?? []).join('\0')}\0`, 'latin1');
  const dylibCmds = (o.dylibs ?? []).map((d) => {
    const name = Buffer.from(`${d}\0`, 'latin1');
    const size = Math.ceil((24 + name.length) / 8) * 8;
    const b = Buffer.alloc(size);
    b.writeUInt32LE(0xc, 0); b.writeUInt32LE(size, 4); b.writeUInt32LE(24, 8); b.writeUInt32LE(2, 12);
    name.copy(b, 24);
    return b;
  });
  const sizeofcmds = 152 + (o.noEncryptionInfo ? 0 : 24) + dylibCmds.reduce((n, b) => n + b.length, 0) + 16;
  const cstrOff = 32 + sizeofcmds;
  const sigOff = Math.ceil((cstrOff + cstr.length) / 16) * 16;
  // Code signature: SuperBlob { CodeDirectory (dummy), Entitlements }
  const entXml = o.entitlements ? Buffer.from(encodeXmlPlist(o.entitlements), 'utf8') : undefined;
  const cd = Buffer.alloc(16); cd.writeUInt32BE(0xfade0c02, 0); cd.writeUInt32BE(16, 4);
  const blobs: [number, Buffer][] = [[0, cd]];
  if (entXml) { const h = Buffer.alloc(8); h.writeUInt32BE(0xfade7171, 0); h.writeUInt32BE(8 + entXml.length, 4); blobs.push([5, Buffer.concat([h, entXml])]); }
  const indexSize = 12 + blobs.length * 8;
  const sigHead = Buffer.alloc(indexSize);
  let bo = indexSize;
  blobs.forEach(([type, b], i) => { sigHead.writeUInt32BE(type, 12 + i * 8); sigHead.writeUInt32BE(bo, 16 + i * 8); bo += b.length; });
  sigHead.writeUInt32BE(0xfade0cc0, 0); sigHead.writeUInt32BE(bo, 4); sigHead.writeUInt32BE(blobs.length, 8);
  const sig = Buffer.concat([sigHead, ...blobs.map(([, b]) => b)]);

  const header = Buffer.alloc(32);
  header.writeUInt32LE(0xfeedfacf, 0); header.writeInt32LE(cputype, 4); header.writeInt32LE(cpusubtype, 8);
  header.writeUInt32LE(2, 12); header.writeUInt32LE(sizeofcmds, 20);
  const seg = Buffer.alloc(152);
  seg.writeUInt32LE(0x19, 0); seg.writeUInt32LE(152, 4); fixed('__TEXT', 16).copy(seg, 8);
  seg.writeBigUInt64LE(0x100000000n, 24); seg.writeBigUInt64LE(BigInt(sigOff), 32); seg.writeBigUInt64LE(0n, 40); seg.writeBigUInt64LE(BigInt(sigOff), 48);
  seg.writeUInt32LE(5, 56); seg.writeUInt32LE(5, 60); seg.writeUInt32LE(1, 64);
  fixed('__cstring', 16).copy(seg, 72); fixed('__TEXT', 16).copy(seg, 88);
  seg.writeBigUInt64LE(0x100000000n + BigInt(cstrOff), 104); seg.writeBigUInt64LE(BigInt(cstr.length), 112); seg.writeUInt32LE(cstrOff, 120); seg.writeUInt32LE(2, 136);
  const enc = Buffer.alloc(24);
  enc.writeUInt32LE(0x2c, 0); enc.writeUInt32LE(24, 4); enc.writeUInt32LE(0x4000, 8); enc.writeUInt32LE(0x1000, 12); enc.writeUInt32LE(o.encrypted ? 1 : 0, 16);
  const cs = Buffer.alloc(16);
  cs.writeUInt32LE(0x1d, 0); cs.writeUInt32LE(16, 4); cs.writeUInt32LE(sigOff, 8); cs.writeUInt32LE(sig.length, 12);
  const cmds = Buffer.concat([seg, ...(o.noEncryptionInfo ? [] : [enc]), ...dylibCmds, cs]);
  header.writeUInt32LE(2 + (o.noEncryptionInfo ? 0 : 1) + dylibCmds.length, 16);
  return Buffer.concat([header, cmds, cstr, Buffer.alloc(sigOff - cstrOff - cstr.length), sig]);
}

/** A universal (fat) Mach-O wrapping thin slices; headers are big-endian. */
export function encodeFat(slices: { cpu: keyof typeof CPU; data: Buffer }[]): Buffer {
  const head = Buffer.alloc(8 + slices.length * 20);
  head.writeUInt32BE(0xcafebabe, 0); head.writeUInt32BE(slices.length, 4);
  const parts: Buffer[] = [head];
  let off = head.length;
  slices.forEach((s, i) => {
    const padTo = Math.ceil(off / 16) * 16;
    if (padTo > off) { parts.push(Buffer.alloc(padTo - off)); off = padTo; }
    const [cputype, cpusubtype] = CPU[s.cpu];
    const h = 8 + i * 20;
    head.writeInt32BE(cputype, h); head.writeInt32BE(cpusubtype, h + 4); head.writeUInt32BE(off, h + 8); head.writeUInt32BE(s.data.length, h + 12); head.writeUInt32BE(4, h + 16);
    parts.push(s.data); off += s.data.length;
  });
  return Buffer.concat(parts);
}

export interface FakeIpa {
  /** App folder name (Payload/<name>.app). */
  name?: string;
  /** Merged over a clean default Info.plist; a key set to undefined is removed. */
  info?: Record<string, PlistIn | undefined>;
  infoFormat?: 'binary' | 'xml';
  /** embedded.mobileprovision contents; omitted = no profile (App Store style). */
  profile?: Record<string, PlistIn>;
  /** Main executable: Mach-O options, raw bytes, or null to leave it out. */
  binary?: FakeMachO | Buffer | null;
  /** Ship PrivacyInfo.xcprivacy (default true). */
  privacyManifest?: boolean;
  /** Extra files, relative to the .app folder. */
  files?: Record<string, Buffer | string>;
}

export const IPA_DEFAULT_INFO: Record<string, PlistIn> = {
  CFBundleIdentifier: 'com.acme.shop',
  CFBundleShortVersionString: '1.2.0',
  CFBundleVersion: '42',
  CFBundleExecutable: 'Shop',
  CFBundleName: 'Shop',
  CFBundleDisplayName: 'Acme Shop',
  MinimumOSVersion: '16.0',
  UIDeviceFamily: [1, 2],
  DTPlatformVersion: '26.1',
  DTSDKName: 'iphoneos26.1',
  DTXcode: '2610',
  NSCameraUsageDescription: 'Scan the barcode on a receipt to add it to your expenses.',
};

/** A synthetic IPA. With no options it is a clean, App Store-style build that should raise no warnings. */
export function fakeIpa(o: FakeIpa & { zip64?: boolean } = {}): Buffer {
  const app = `Payload/${o.name ?? 'Shop'}.app/`;
  const info: Record<string, PlistIn> = { ...IPA_DEFAULT_INFO };
  for (const [k, v] of Object.entries(o.info ?? {})) { if (v === undefined) delete info[k]; else info[k] = v; }
  const files: Record<string, Buffer | string> = {
    'Info.plist': o.infoFormat === 'xml' ? encodeXmlPlist(info) : encodeBplist(info),
  };
  if (o.privacyManifest !== false) files['PrivacyInfo.xcprivacy'] = encodeXmlPlist({ NSPrivacyTracking: false, NSPrivacyAccessedAPITypes: [] });
  if (o.profile) files['embedded.mobileprovision'] = fakeMobileprovision(o.profile);
  if (o.binary !== null) {
    const exe = typeof info.CFBundleExecutable === 'string' ? info.CFBundleExecutable : 'Shop';
    files[exe] = Buffer.isBuffer(o.binary) ? o.binary : encodeMachO(o.binary ?? {});
  }
  Object.assign(files, o.files ?? {});
  return zip(Object.fromEntries(Object.entries(files).map(([k, v]) => [`${app}${k}`, v])), { deflate: true, zip64: o.zip64 });
}
