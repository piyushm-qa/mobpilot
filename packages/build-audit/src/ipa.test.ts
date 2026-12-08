import { describe, expect, it } from 'vitest';
import { PlistUid, extractEmbeddedPlist, isDict, parseBplist, parsePlist, parseXmlPlist, plistStrings, type PlistDict } from './plist';
import { printableStrings, readMachO } from './macho';
import { bplistRaw, encodeBplist, encodeFat, encodeMachO, encodeXmlPlist, fakeIpa, fakeMobileprovision, IPA_DEFAULT_INFO, zip, type FakeIpa } from './testing';
import { auditBrief, auditIpa, auditMarkdown, RULES_AS_OF, type AuditResult } from './index';
import { usageIssue } from './ipa';

/** Written by Python's plistlib (FMT_BINARY), so the reader is checked against an independent encoder. */
const PYTHON_BPLIST = 'YnBsaXN0MDDbAQIDBAUGBwgJCgsMDQ4PEBgZExobHlNCaWdUQmxvYl8QE0NGQnVuZGxlRGlzcGxheU5hbWVfEBJDRkJ1bmRsZUlkZW50aWZpZXJfEBZOU0FwcFRyYW5zcG9ydFNlY3VyaXR5U05lZ1NPZmZST25SUGleVUlEZXZpY2VGYW1pbHlUV2hlbhMAAAEAAAAABUMAAf9mAEMAYQBmAOkAICYVXWNvbS5hY21lLnNob3DSERITFF8QFk5TQWxsb3dzQXJiaXRyYXJ5TG9hZHNfEBJOU0V4Y2VwdGlvbkRvbWFpbnMJ0RUWXxAPbGVnYWN5LmFjbWUuY29t0RcTXxAiTlNFeGNlcHRpb25BbGxvd3NJbnNlY3VyZUhUVFBMb2FkcxP//////////QgjQAoAAAAAAACiHB0QARACM0HIdFBSgAAAAAgAHwAjACgAPgBTAGwAcAB0AHcAegCJAI4AlwCbAKgAtgC7ANQA6QDqAO0A/wECAScBMAExAToBPQE/AUEAAAAAAAACAQAAAAAAAAAfAAAAAAAAAAAAAAAAAAABSg==';

describe('plist reader', () => {
  it('reads a binary plist written by another encoder (all scalar types, nesting, UTF-16 strings)', () => {
    const v = parseBplist(Buffer.from(PYTHON_BPLIST, 'base64')) as PlistDict;
    expect(v.CFBundleIdentifier).toBe('com.acme.shop');
    expect(v.CFBundleDisplayName).toBe('Café ☕');
    expect(v.Big).toBe(2 ** 40 + 5);
    expect(v.Neg).toBe(-3);
    expect(v.Pi).toBe(3.25);
    expect(v.On).toBe(true);
    expect(v.Off).toBe(false);
    expect((v.When as Date).toISOString()).toBe('2027-01-02T03:04:05.000Z');
    expect([...(v.Blob as Buffer)]).toEqual([0, 1, 255]);
    expect(v.UIDeviceFamily).toEqual([1, 2]);
    const ats = v.NSAppTransportSecurity as PlistDict;
    expect(ats.NSAllowsArbitraryLoads).toBe(true);
    expect((ats.NSExceptionDomains as PlistDict)['legacy.acme.com']).toEqual({ NSExceptionAllowsInsecureHTTPLoads: true });
  });

  it('round-trips the test encoder in both formats', () => {
    const value = { a: 'x', list: ['é', 300, 70000, 2 ** 33, 1.5, false], long: 'y'.repeat(40), nested: { d: new Date('2026-12-08T10:00:00Z'), data: Buffer.from('hi') } };
    for (const parsed of [parsePlist(encodeBplist(value)), parsePlist(Buffer.from(encodeXmlPlist(value)))]) {
      expect(parsed).toEqual(value);
    }
  });

  it('reads XML plists: entities, CDATA, empty elements, comments, BOMs', () => {
    const xml = `﻿<?xml version="1.0"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><!-- a comment <dict> --><dict>
  <key>A&amp;B</key><string>1 &lt; 2 &#x263A; &#65;</string>
  <key>Empty</key><string/>
  <key>Cdata</key><string><![CDATA[<b>bold</b>]]></string>
  <key>Arr</key><array/>
  <key>Dict</key><dict/>
  <key>Int</key><integer> -7 </integer>
  <key>Data</key><data>
    aGVs
    bG8=
  </data>
</dict></plist>`;
    expect(parsePlist(Buffer.from(xml, 'utf8'))).toEqual({ 'A&B': '1 < 2 ☺ A', Empty: '', Cdata: '<b>bold</b>', Arr: [], Dict: {}, Int: -7, Data: Buffer.from('hello') });
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(encodeXmlPlist({ k: 'v' }), 'utf16le')]);
    expect(parsePlist(utf16)).toEqual({ k: 'v' });
  });

  it('reads UIDs and keeps a "__proto__" key as plain data', () => {
    const uid = bplistRaw([Buffer.from([0xa1, 1]), Buffer.from([0x81, 0x01, 0x02])], 0, 1);
    const [u] = parseBplist(uid) as PlistValueArray;
    expect(u).toBeInstanceOf(PlistUid);
    expect((u as PlistUid).uid).toBe(0x0102);
    const xml = '<plist><dict><key>__proto__</key><dict><key>polluted</key><true/></dict></dict></plist>';
    const bin = encodeBplist(JSON.parse('{"__proto__": {"polluted": true}}'));
    for (const proto of [parseXmlPlist(xml), parseBplist(bin)] as PlistDict[]) {
      expect(Object.keys(proto)).toEqual(['__proto__']);
      expect((proto as Record<string, unknown>).polluted).toBeUndefined();
      expect(isDict(proto)).toBe(true);
    }
    expect(isDict(u)).toBe(false);
  });

  it('survives hostile binary plists: cycles, shared subtrees, bad offsets and lengths', () => {
    // Object 0 is an array that contains itself.
    expect(parseBplist(bplistRaw([Buffer.from([0xa1, 0])], 0, 1))).toEqual([null]);
    // 20 levels where each array references the next one twice: 2^20 paths, but only 21 objects.
    const objs: Buffer[] = [];
    for (let i = 0; i < 20; i++) objs.push(Buffer.from([0xa2, i + 1, i + 1]));
    objs.push(Buffer.from([0x51, 0x78]));
    const shared = parseBplist(bplistRaw(objs, 0, 1));
    // Each shared array is walked once: the innermost one's two entries, not 2^20 copies.
    expect(plistStrings(shared)).toEqual(['x', 'x']);
    // A string that claims to be longer than the file.
    expect(() => parseBplist(bplistRaw([Buffer.from([0x5f, 0x13, 0x7f, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff])], 0, 1))).toThrow(/plist/i);
    // A trailer that points the offset table past the end of the file.
    const bad = bplistRaw([Buffer.from([0x09])], 0, 1);
    bad.writeBigUInt64BE(0xffffffffn, bad.length - 8);
    expect(() => parseBplist(bad)).toThrow(/plist/i);
    // Object count far larger than the file.
    const many = bplistRaw([Buffer.from([0x09])], 0, 1);
    many.writeBigUInt64BE(1n << 40n, many.length - 24);
    expect(() => parseBplist(many)).toThrow(/plist/i);
    // Deep nesting is cut off instead of overflowing the stack.
    const deep: Buffer[] = [];
    for (let i = 0; i < 5000; i++) deep.push(Buffer.from([0xa1, (i + 1) >> 8, (i + 1) & 0xff]));
    deep.push(Buffer.from([0x09]));
    expect(() => parseBplist(bplistRaw(deep, 0, 2))).not.toThrow();
    expect(() => parseXmlPlist(`<plist>${'<array>'.repeat(5000)}${'</array>'.repeat(5000)}</plist>`)).toThrow(/deep/i);
  });

  it('reads hostile XML plists in linear time: many elements, an unclosed tag, many CDATA sections', () => {
    const started = Date.now();
    expect((parseXmlPlist(`<plist><array>${'<string>a</string>'.repeat(200_000)}</array></plist>`) as string[]).length).toBe(200_000);
    // A tag with a long name and no ">" used to make the tag regex backtrack quadratically.
    expect(() => parseXmlPlist(`<plist><${'a'.repeat(200_000)}`)).toThrow(/bad tag/);
    expect(parseXmlPlist(`<string>${'<![CDATA[x]]>'.repeat(100_000)}</string>`)).toBe('x'.repeat(100_000));
    expect(Date.now() - started).toBeLessThan(3000);
    // A close tag inside a CDATA section is text, and the real close tag after it ends the element.
    expect(parseXmlPlist('<array><string><![CDATA[a</string>b]]>c</string><string>d</string></array>')).toEqual(['a</string>bc', 'd']);
  }, 15_000);

  it('extracts the plist from a provisioning profile', () => {
    const p = extractEmbeddedPlist(fakeMobileprovision({ Name: 'Acme Ad Hoc', TeamIdentifier: ['ABCDE12345'], ExpirationDate: new Date('2027-03-01T00:00:00Z') })) as PlistDict;
    expect(p.Name).toBe('Acme Ad Hoc');
    expect(p.TeamIdentifier).toEqual(['ABCDE12345']);
    expect((p.ExpirationDate as Date).toISOString()).toBe('2027-03-01T00:00:00.000Z');
    expect(extractEmbeddedPlist(Buffer.from('no plist here'))).toBeUndefined();
  });

  it('rejects files that are not plists', () => {
    expect(() => parsePlist(Buffer.from('{ "json": true }'))).toThrow(/plist/i);
    expect(() => parseBplist(Buffer.from('bplist00'))).toThrow(/plist/i);
  });
});

type PlistValueArray = ReturnType<typeof parseBplist>[];

/** Rewrites the uncompressed size the ZIP central directory declares for one entry, as a zip bomb would. */
function forgeDeclaredSize(data: Buffer, name: string, size: number): Buffer {
  const out = Buffer.from(data);
  for (let i = out.indexOf('PK\x01\x02'); i >= 0; i = out.indexOf('PK\x01\x02', i + 4)) {
    if (out.toString('latin1', i + 46, i + 46 + out.readUInt16LE(i + 28)).endsWith(`/${name}`)) {
      out.writeUInt32LE(size, i + 24);
      return out;
    }
  }
  throw new Error(`No central directory entry for ${name}`);
}

describe('Mach-O reader', () => {
  const ents = { 'get-task-allow': true, 'aps-environment': 'development' };

  it('reads architecture, encryption, linked dylibs and signed entitlements of a thin binary', () => {
    const m = readMachO(encodeMachO({ cpu: 'arm64', encrypted: false, entitlements: ents, strings: ['https://api.acme.com/v1/orders', 'short'], dylibs: ['/usr/lib/swift/libswiftCore.dylib', '@rpath/FirebaseCore.framework/FirebaseCore'] }))!;
    expect(m.archs).toEqual(['arm64']);
    expect(m.encrypted).toBe(false);
    expect(m.dylibs).toEqual(['/usr/lib/swift/libswiftCore.dylib', '@rpath/FirebaseCore.framework/FirebaseCore']);
    expect(parseXmlPlist(m.entitlements!)).toEqual(ents);
    expect(m.stringRanges).toHaveLength(1);
  });

  it('reports encryption from LC_ENCRYPTION_INFO_64 and false when the command is missing', () => {
    expect(readMachO(encodeMachO({ encrypted: true }))!.encrypted).toBe(true);
    expect(readMachO(encodeMachO({ noEncryptionInfo: true }))!.encrypted).toBe(false);
    expect(readMachO(encodeMachO({}))!.entitlements).toBeUndefined();
  });

  it('reads every architecture of a fat binary', () => {
    const fat = encodeFat([{ cpu: 'x86_64', data: encodeMachO({ cpu: 'x86_64' }) }, { cpu: 'arm64', data: encodeMachO({ cpu: 'arm64', entitlements: ents, strings: ['https://fat.acme.com/x'] }) }]);
    const m = readMachO(fat)!;
    expect(m.archs).toEqual(['x86_64', 'arm64']);
    expect(m.encrypted).toBe(false);
    expect(parseXmlPlist(m.entitlements!)).toEqual(ents);
    expect(printableStrings(fat, m.stringRanges)).toContain('https://fat.acme.com/x');
    expect(readMachO(encodeFat([{ cpu: 'arm64e', data: encodeMachO({ cpu: 'arm64e', encrypted: true }) }]))).toMatchObject({ archs: ['arm64e'], encrypted: true });
  });

  it('extracts printable strings of at least 6 characters from the string sections', () => {
    const bin = encodeMachO({ strings: ['https://api.acme.com/v1/orders', 'short', 'AKIA0123456789ABCDEF'] });
    const m = readMachO(bin)!;
    const s = printableStrings(bin, m.stringRanges);
    expect(s).toEqual(['https://api.acme.com/v1/orders', 'AKIA0123456789ABCDEF']);
    expect(printableStrings(Buffer.from('ab\0abcdef\x01ghijklmn'))).toEqual(['abcdef', 'ghijklmn']);
  });

  it('returns null for non-Mach-O data and never reads past the buffer', () => {
    expect(readMachO(Buffer.from('not a binary at all, just text'))).toBeNull();
    expect(readMachO(Buffer.alloc(3))).toBeNull();
    // Java class files share the 0xcafebabe magic; the "architecture count" is the class version.
    const java = Buffer.alloc(64); java.writeUInt32BE(0xcafebabe, 0); java.writeUInt32BE(0x00000041, 4);
    expect(readMachO(java)).toBeNull();
    // Header claims huge load commands and a code signature far outside the file.
    const bin = encodeMachO({ entitlements: ents });
    const truncated = bin.subarray(0, 200);
    expect(() => readMachO(truncated)).not.toThrow();
    const lying = Buffer.from(bin); lying.writeUInt32LE(0xffffffff, 16); lying.writeUInt32LE(0xffffffff, 20);
    expect(() => readMachO(lying)).not.toThrow();
    // Fat header with a slice offset past the end.
    const fat = encodeFat([{ cpu: 'arm64', data: encodeMachO({}) }]); fat.writeUInt32BE(0x7fffffff, 16);
    expect(readMachO(fat)?.archs).toEqual(['arm64']);
  });
});

// ─── auditIpa ────────────────────────────────────────────────────────────────

const NOW = new Date('2026-12-08T12:00:00Z');
const audit = (o: FakeIpa = {}) => auditIpa({ name: 'Shop.ipa', data: fakeIpa(o), now: NOW });
const ids = (r: AuditResult) => r.findings.map((f) => f.id);
const finding = (r: AuditResult, id: string) => r.findings.find((f) => f.id === id);
const TEAM = { TeamName: 'Acme Corp', TeamIdentifier: ['ABCDE12345'] };
const DEVICES = ['00008030-001A2B3C4D5E6F70', '00008101-000A1B2C3D4E5F60'];
// Fake credentials, assembled at runtime so secret scanners don't flag this file.
const STRIPE = ['sk', 'live', 'abcdefghijklmnopqrstuvwx1234'].join('_');
const GOOGLE_KEY = `AIza${'SyA1234567890abcdefghijklmnopqrstuv'}`;

describe('iOS build audit (IPA)', () => {
  it('a clean App Store-style build raises no warnings', () => {
    const r = audit();
    expect(r.platform).toBe('ios');
    expect(r.findings.filter((f) => f.severity !== 'info')).toEqual([]);
    expect(ids(r).every((id) => id === 'ios.app-privacy')).toBe(true);
    expect(r.app).toEqual({
      packageName: 'com.acme.shop', versionName: '1.2.0', framework: 'Native (Objective-C)', debuggable: false, testOnly: false, allowBackup: false,
      usesCleartextTraffic: false, networkSecurityConfig: { present: false, cleartextDomains: [], userCerts: false, pinning: false, baseCleartext: false },
      sizeBytes: fakeIpa().length, abis: ['arm64'], nativeLibs: 0, pageSize16k: null, signing: { v1: false, v2plus: false, debugCert: false },
    });
    expect(r.ios).toMatchObject({ displayName: 'Acme Shop', build: '42', minimumOS: '16.0', deviceFamily: ['iPhone', 'iPad'], distribution: 'app-store', encrypted: false, privacyManifest: true, fileSharing: false, urlSchemes: [], backgroundModes: [] });
    expect(r.ios!.profile).toBeUndefined();
    expect(r.permissions).toEqual([{ name: 'NSCameraUsageDescription', label: 'Camera', protection: 'dangerous', purpose: IPA_DEFAULT_INFO.NSCameraUsageDescription, status: 'ok', note: undefined }]);
    expect(r.exported).toEqual([]);
    expect(r.rulesAsOf).toBe(RULES_AS_OF);
    const counts = { blocker: 0, high: 0, medium: 0, low: 0, info: 0, clarify: 0 };
    for (const f of r.findings) { counts[f.severity]++; if (f.clarify) counts.clarify++; }
    expect(r.counts).toEqual(counts);
  });

  it('reads an XML Info.plist the same way as a binary one', () => {
    const info = { NSAppTransportSecurity: { NSAllowsArbitraryLoads: true }, CFBundleURLTypes: [{ CFBundleURLSchemes: ['acmeshop'] }] };
    const bin = audit({ info });
    const xml = audit({ info, infoFormat: 'xml' });
    expect(xml.app).toEqual({ ...bin.app, sizeBytes: xml.app.sizeBytes });
    expect(xml.ios).toEqual(bin.ios);
    expect(ids(xml)).toEqual(ids(bin));
  });

  it('throws a clear error for files that are not IPAs', () => {
    const apk = zip({ 'AndroidManifest.xml': 'x', 'classes.dex': 'y' });
    expect(() => auditIpa({ name: 'app.apk', data: apk })).toThrow('No Payload/*.app found — is this an IPA?');
    expect(() => auditIpa({ name: 'notes.txt', data: Buffer.from('just some text, not a zip at all') })).toThrow(/not a ZIP\/IPA/);
    expect(() => auditIpa({ name: 'x.ipa', data: zip({ 'Payload/Shop.app/Shop': 'binary only' }) })).toThrow(/No readable Info.plist/);
    expect(() => auditIpa({ name: 'x.ipa', data: zip({ 'Payload/Shop.app/Info.plist': '{"json": true}' }) })).toThrow(/Info.plist .* could not be read/);
  });

  it('detects the distribution: development, ad-hoc, enterprise, app-store, unknown', () => {
    const future = new Date('2027-06-01T00:00:00Z');
    const dist = (o: FakeIpa) => audit(o).ios!.distribution;
    expect(dist({ binary: { entitlements: { 'get-task-allow': true } }, profile: { Name: 'Dev', ...TEAM, ProvisionedDevices: DEVICES, ExpirationDate: future, Entitlements: { 'get-task-allow': true } } })).toBe('development');
    // Without signed entitlements, the profile's entitlements decide.
    expect(dist({ binary: {}, profile: { Name: 'Dev', ProvisionedDevices: DEVICES, ExpirationDate: future, Entitlements: { 'get-task-allow': true } } })).toBe('development');
    expect(dist({ binary: { entitlements: { 'get-task-allow': false } }, profile: { Name: 'Ad Hoc', ...TEAM, ProvisionedDevices: DEVICES, ExpirationDate: future } })).toBe('ad-hoc');
    expect(dist({ binary: { entitlements: { 'get-task-allow': false } }, profile: { Name: 'In House', ...TEAM, ProvisionsAllDevices: true, ExpirationDate: future } })).toBe('enterprise');
    expect(dist({})).toBe('app-store');
    expect(dist({ binary: { encrypted: true } })).toBe('app-store');
    expect(dist({ binary: { entitlements: { 'get-task-allow': false } }, profile: { Name: 'App Store', ...TEAM, ExpirationDate: future } })).toBe('app-store');
    expect(dist({ files: { 'embedded.mobileprovision': Buffer.from('not a profile') } })).toBe('unknown');
  });

  it('reports a development build, its profile and the push sandbox', () => {
    const r = audit({
      binary: { entitlements: { 'get-task-allow': true, 'aps-environment': 'development', 'com.apple.developer.associated-domains': ['applinks:acme.com', 'webcredentials:acme.com'] } },
      profile: { Name: 'Acme Dev', ...TEAM, ProvisionedDevices: DEVICES, ExpirationDate: new Date('2027-06-01T00:00:00Z'), Entitlements: { 'get-task-allow': true } },
    });
    expect(r.app.debuggable).toBe(true);
    expect(r.app.signing.debugCert).toBe(true);
    expect(r.ios).toMatchObject({
      distribution: 'development', pushEnvironment: 'development', associatedDomains: ['applinks:acme.com', 'webcredentials:acme.com'],
      entitlements: ['aps-environment', 'com.apple.developer.associated-domains', 'get-task-allow'],
      profile: { name: 'Acme Dev', teamName: 'Acme Corp', teamId: 'ABCDE12345', expires: '2027-06-01T00:00:00.000Z', devices: DEVICES },
    });
    expect(finding(r, 'ios.build.development')).toMatchObject({ severity: 'info', area: 'quality' });
    expect(finding(r, 'ios.build.development')!.detail).toMatch(/must not be submitted/);
    expect(finding(r, 'ios.push.sandbox')?.severity).toBe('info');
    expect(ids(r)).not.toContain('ios.profile.expiring');
    // aps-environment=development on an ad-hoc build is unexpected: low instead of info.
    const adHoc = audit({ binary: { entitlements: { 'aps-environment': 'development' } }, profile: { Name: 'Ad Hoc', ProvisionedDevices: DEVICES } });
    expect(finding(adHoc, 'ios.push.sandbox')?.severity).toBe('low');
    expect(ids(audit({ binary: { entitlements: { 'aps-environment': 'production' } } }))).not.toContain('ios.push.sandbox');
  });

  it('flags an expired or soon-expiring provisioning profile, using the audit date', () => {
    const withExpiry = (d: string) => audit({ profile: { Name: 'Acme Ad Hoc', ProvisionedDevices: DEVICES, ExpirationDate: new Date(d) } });
    const expired = finding(withExpiry('2026-12-01T00:00:00Z'), 'ios.profile.expired')!;
    expect(expired).toMatchObject({ severity: 'blocker', title: 'Provisioning profile expired on 2026-12-01', affects: ['Acme Ad Hoc'] });
    expect(expired.detail).toMatch(/refuses to launch/);
    expect(finding(withExpiry('2026-12-18T00:00:00Z'), 'ios.profile.expiring')).toMatchObject({ severity: 'medium', title: 'Provisioning profile expires in 9 days (2026-12-18)' });
    const later = withExpiry('2027-03-01T00:00:00Z');
    expect(ids(later).filter((id) => id.startsWith('ios.profile'))).toEqual([]);
    expect(later.ios!.profile!.expires).toBe('2027-03-01T00:00:00.000Z');
  });

  it('reports App Transport Security exceptions, and stays quiet when ATS is on', () => {
    const r = audit({
      info: { NSAppTransportSecurity: { NSAllowsArbitraryLoads: true, NSExceptionDomains: {
        'legacy.acme.com': { NSExceptionAllowsInsecureHTTPLoads: true, NSIncludesSubdomains: true },
        'old-tls.acme.com': { NSExceptionMinimumTLSVersion: 'TLSv1.0' },
        'fine.acme.com': { NSExceptionMinimumTLSVersion: 'TLSv1.2' },
      }, NSPinnedDomains: { 'api.acme.com': { NSIncludesSubdomains: true } } } },
      binary: { strings: ['http://cdn.acme.com/img'] },
    });
    expect(finding(r, 'ios.ats.arbitrary-loads')).toMatchObject({ severity: 'high', area: 'security', affects: ['cdn.acme.com'] });
    expect(finding(r, 'ios.ats.insecure-domains')).toMatchObject({ severity: 'medium', affects: ['legacy.acme.com (+ subdomains): plain HTTP', 'old-tls.acme.com: TLSv1.0'] });
    expect(r.ios!.ats).toEqual({ arbitraryLoads: true, arbitraryLoadsInWebContent: false, localNetworking: false, insecureDomains: ['legacy.acme.com', 'old-tls.acme.com'], pinnedDomains: ['api.acme.com'] });
    expect(r.app.usesCleartextTraffic).toBe(true);
    expect(r.app.networkSecurityConfig).toEqual({ present: true, cleartextDomains: ['legacy.acme.com', 'old-tls.acme.com'], userCerts: false, pinning: true, baseCleartext: true });
    expect(finding(r, 'ios.ats.arbitrary-loads')!.policy?.[0]?.url).toBe('https://developer.apple.com/documentation/bundleresources/information-property-list/nsapptransportsecurity');
    expect(ids(r)).not.toContain('ios.http-urls');

    // With a narrower global key present, iOS 10+ ignores NSAllowsArbitraryLoads.
    const ignored = audit({ info: { NSAppTransportSecurity: { NSAllowsArbitraryLoads: true, NSAllowsArbitraryLoadsInWebContent: true, NSAllowsLocalNetworking: true } } });
    expect(finding(ignored, 'ios.ats.arbitrary-loads')).toMatchObject({ severity: 'low', title: 'NSAllowsArbitraryLoads is set but ignored on iOS 10 and later' });
    expect(finding(ignored, 'ios.ats.web-content')?.severity).toBe('medium');
    expect(finding(ignored, 'ios.ats.local-networking')?.severity).toBe('info');

    // ATS on: an http:// URL in the code is reported as a request that will fail.
    const on = audit({ binary: { strings: ['http://cdn.acme.com/img'] } });
    expect(ids(on).filter((id) => id.startsWith('ios.ats'))).toEqual([]);
    expect(finding(on, 'ios.http-urls')).toMatchObject({ severity: 'low', affects: ['cdn.acme.com'] });
  });

  it('flags a missing privacy manifest', () => {
    expect(finding(audit({ privacyManifest: false }), 'ios.privacy-manifest.missing')).toMatchObject({ severity: 'high', area: 'apple' });
    expect(finding(audit({ privacyManifest: false }), 'ios.privacy-manifest.missing')!.policy!.map((p) => p.url)).toEqual([
      'https://developer.apple.com/documentation/bundleresources/privacy-manifest-files',
      'https://developer.apple.com/documentation/bundleresources/describing-use-of-required-reason-api',
    ]);
    expect(ids(audit())).not.toContain('ios.privacy-manifest.missing');
  });

  it('rates purpose strings: specific texts pass, empty / placeholder / generic ones need review', () => {
    const r = audit({ info: {
      NSCameraUsageDescription: 'Scan the barcode on a receipt to add it to your expenses.',
      NSPhotoLibraryUsageDescription: 'This app needs access to your photos.',
      NSMicrophoneUsageDescription: 'TODO',
      NSLocationWhenInUseUsageDescription: '$(PRODUCT_NAME) uses your location',
      NSContactsUsageDescription: '',
      NSBluetoothAlwaysUsageDescription: 'Lorem ipsum dolor sit amet, consectetur.',
      NSFaceIDUsageDescription: 'Unlock your saved cards with Face ID instead of your password.',
    } });
    const status = Object.fromEntries(r.permissions.map((p) => [p.name, p.status]));
    expect(status).toEqual({
      NSCameraUsageDescription: 'ok', NSFaceIDUsageDescription: 'ok',
      NSPhotoLibraryUsageDescription: 'review', NSMicrophoneUsageDescription: 'review', NSLocationWhenInUseUsageDescription: 'review', NSContactsUsageDescription: 'review', NSBluetoothAlwaysUsageDescription: 'review',
    });
    const note = (k: string) => r.permissions.find((p) => p.name === k)!.note;
    expect(note('NSPhotoLibraryUsageDescription')).toMatch(/Generic/);
    expect(note('NSMicrophoneUsageDescription')).toMatch(/placeholder/);
    expect(note('NSLocationWhenInUseUsageDescription')).toMatch(/build setting/);
    expect(note('NSContactsUsageDescription')).toMatch(/Empty/);
    expect(r.permissions.find((p) => p.name === 'NSFaceIDUsageDescription')).toMatchObject({ label: 'Face ID', protection: 'normal' });
    const weak = finding(r, 'ios.usage.weak')!;
    expect(weak).toMatchObject({ severity: 'medium', area: 'apple', title: '5 permission texts need rewriting' });
    expect(weak.affects).toContain('NSMicrophoneUsageDescription: "TODO"');
    expect(weak.policy?.[0]?.name).toMatch(/5\.1\.1/);
    expect(r.ios!.usageDescriptions.NSMicrophoneUsageDescription).toBe('TODO');
    expect(ids(audit())).not.toContain('ios.usage.weak');
  });

  it('flags a linked framework whose purpose string is missing or empty', () => {
    const contacts = { dylibs: ['/System/Library/Frameworks/Contacts.framework/Contacts', '/System/Library/Frameworks/UIKit.framework/UIKit'] };
    const r = audit({ binary: contacts });
    const f = finding(r, 'ios.usage.missing')!;
    expect(f).toMatchObject({ severity: 'medium', area: 'apple', affects: ['Contacts.framework → NSContactsUsageDescription'] });
    expect(f.clarify).toMatch(/Contacts/);
    expect(r.permissions.find((p) => p.name === 'NSContactsUsageDescription')).toMatchObject({ status: 'review', purpose: '', note: 'Missing from Info.plist, but the app links Contacts.framework.' });
    // An empty text counts as missing, and is not reported twice.
    const empty = audit({ binary: contacts, info: { NSContactsUsageDescription: '' } });
    expect(ids(empty)).toContain('ios.usage.missing');
    expect(ids(empty)).not.toContain('ios.usage.weak');
    expect(empty.permissions.filter((p) => p.name === 'NSContactsUsageDescription')).toHaveLength(1);
    // A real text for the framework silences it.
    expect(ids(audit({ binary: contacts, info: { NSContactsUsageDescription: 'Find friends who already use Acme Shop to split orders with them.' } }))).not.toContain('ios.usage.missing');
  });

  it('finds endpoints, API routes and masked credentials in the code and bundle files', () => {
    const r = audit({
      binary: { strings: ['https://api.acme.com/v1/orders', 'http://staging.acme.com/api', 'api/v1/users/{id}', STRIPE, 'https://www.apple.com/DTDs/PropertyList-1.0.dtd'] },
      files: { 'GoogleService-Info.plist': encodeBplist({ API_KEY: GOOGLE_KEY, DATABASE_URL: 'https://acme-shop.firebaseio.com' }) },
    });
    const kind = Object.fromEntries(r.endpoints.map((e) => [e.host, e.kind]));
    expect(kind).toEqual({ 'api.acme.com': 'first-party', 'staging.acme.com': 'non-production', 'acme-shop.firebaseio.com': 'sdk' });
    expect(r.apiPaths).toEqual(['api/v1/users/{id}']);
    const stripe = r.secrets.find((s) => s.kind === 'Stripe secret key')!;
    expect(stripe).toMatchObject({ severity: 'blocker', file: 'Shop', value: 'sk_liv…1234' });
    expect(JSON.stringify(r)).not.toContain(STRIPE);
    expect(JSON.stringify(r)).not.toContain(GOOGLE_KEY);
    expect(r.secrets.find((s) => s.kind === 'Google API key')).toMatchObject({ severity: 'low', file: 'GoogleService-Info.plist' });
    expect(r.secrets.find((s) => s.kind === 'Google API key')!.note).toMatch(/bundle ID/);
    expect(finding(r, 'ios.secret.Stripe secret key')).toMatchObject({ severity: 'blocker', area: 'security' });
    expect(finding(r, 'ios.secret.Stripe secret key')!.detail).toMatch(/inside an IPA/);
    expect(finding(r, 'ios.secret.Google API key')!.recommendation).toMatch(/iOS apps: bundle ID/);
    expect(finding(r, 'ios.non-prod')).toMatchObject({ severity: 'medium', affects: ['staging.acme.com'] });
    expect(r.counts.blocker).toBe(1);
  });

  it('does not scan an encrypted binary, and says so plainly', () => {
    const strings = ['https://api.acme.com/v1/orders', 'http://staging.acme.com/api', STRIPE];
    const open = audit({ binary: { strings } });
    const locked = audit({ binary: { strings, encrypted: true }, files: { 'config.json': '{"url": "https://cdn.acme.com/app"}' } });
    expect(open.ios!.encrypted).toBe(false);
    expect(open.endpoints.length).toBe(2);
    expect(locked.ios!.encrypted).toBe(true);
    expect(locked.endpoints.map((e) => e.host)).toEqual(['cdn.acme.com']); // bundle files are still read
    expect(locked.secrets).toEqual([]);
    const f = finding(locked, 'ios.binary.encrypted')!;
    expect(f).toMatchObject({ severity: 'info', title: 'Encrypted binary: the app code was not scanned', affects: ['Shop'] });
    expect(f.detail).toMatch(/not in this report/);
    expect(ids(open)).not.toContain('ios.binary.encrypted');
    // A missing executable is reported too, instead of silently skipping the code checks.
    expect(finding(audit({ binary: null }), 'ios.binary.unreadable')?.severity).toBe('info');
  });

  it('detects the framework and SDKs from the bundle and the code', () => {
    const flutter = audit({ files: { 'Frameworks/Flutter.framework/Flutter': encodeMachO({}), 'Frameworks/App.framework/App': encodeMachO({ strings: ['https://api.acme.com/dart'] }) } });
    expect(flutter.app.framework).toBe('Flutter');
    expect(flutter.sdks.map((s) => s.id)).toContain('flutter');
    expect(flutter.ios!.frameworks).toEqual(['App', 'Flutter']);
    expect(flutter.app.nativeLibs).toBe(2);
    expect(flutter.endpoints.map((e) => e.host)).toContain('api.acme.com'); // Dart strings in App.framework are scanned

    expect(audit({ files: { 'main.jsbundle': 'var api="https://api.acme.com/rn";' } }).app.framework).toBe('React Native');
    expect(audit({ files: { 'main.jsbundle': 'x', 'Expo.plist': encodeXmlPlist({ EXUpdatesEnabled: true }) } }).app.framework).toBe('React Native (Expo)');
    expect(audit({ files: { 'Frameworks/hermes.framework/hermes': 'x' } }).app.framework).toBe('React Native');
    expect(audit({ files: { 'Frameworks/UnityFramework.framework/UnityFramework': 'x' } }).app.framework).toBe('Unity');
    expect(audit({ files: { 'Frameworks/Capacitor.framework/Capacitor': 'x', 'public/index.html': '<html></html>' } }).app.framework).toBe('Capacitor (web view)');
    expect(audit({ files: { 'www/cordova.js': '//', 'www/index.html': '<html></html>' } }).app.framework).toBe('Cordova (web view)');
    expect(audit({ files: { 'Microsoft.iOS.dll': 'x' } }).app.framework).toBe('Xamarin / .NET MAUI');
    expect(audit({ binary: { dylibs: ['/usr/lib/swift/libswiftCore.dylib'] } }).app.framework).toBe('Native (Swift)');

    const sdks = audit({
      binary: { strings: ['GADMobileAds'], dylibs: ['@rpath/FirebaseCore.framework/FirebaseCore'] },
      files: { 'Frameworks/FirebaseCrashlytics.framework/FirebaseCrashlytics': 'x', 'Frameworks/AppsFlyerLib.framework/AppsFlyerLib': 'x', 'Sentry_Sentry.bundle/PrivacyInfo.xcprivacy': 'x' },
    });
    expect(sdks.sdks.map((s) => s.id).sort()).toEqual(['admob', 'appsflyer', 'crashlytics', 'firebase-core', 'sentry']);
    expect(sdks.sdks.find((s) => s.id === 'crashlytics')).toMatchObject({ name: 'Firebase Crashlytics', category: 'crash' });
    expect(finding(sdks, 'ios.app-privacy')!.affects).toContain('AppsFlyer: Advertising ID, install attribution, device info');
  });

  it('reads every architecture of a fat executable', () => {
    const fat = encodeFat([{ cpu: 'x86_64', data: encodeMachO({ cpu: 'x86_64' }) }, { cpu: 'arm64', data: encodeMachO({ cpu: 'arm64', strings: ['https://api.acme.com/fat'] }) }]);
    const r = audit({ binary: fat });
    expect(r.app.abis).toEqual(['x86_64', 'arm64']);
    expect(r.endpoints.map((e) => e.host)).toEqual(['api.acme.com']);
  });

  it('flags URL schemes, file sharing, background location, old iOS and an old Xcode', () => {
    const r = audit({ info: {
      CFBundleURLTypes: [{ CFBundleURLSchemes: ['acmeshop', 'fb1234567890'] }, { CFBundleURLSchemes: ['acmeshop'] }],
      UIFileSharingEnabled: true,
      UIBackgroundModes: ['location', 'remote-notification'],
      MinimumOSVersion: '13.0',
      DTXcode: '1620', DTSDKName: 'iphoneos18.2',
    } });
    expect(finding(r, 'ios.url-schemes')).toMatchObject({ severity: 'low', area: 'security', affects: ['acmeshop', 'fb1234567890'] });
    expect(finding(r, 'ios.url-schemes')!.policy!.map((p) => p.url)).toContain('https://developer.apple.com/documentation/xcode/supporting-universal-links-in-your-app');
    expect(finding(r, 'ios.file-sharing')).toMatchObject({ severity: 'medium', area: 'privacy' });
    expect(finding(r, 'ios.background-location')).toMatchObject({ severity: 'medium', area: 'apple' });
    expect(finding(r, 'ios.min-os')).toMatchObject({ severity: 'info', title: 'Supports iOS 13.0 and later' });
    expect(finding(r, 'ios.sdk.outdated')).toMatchObject({ severity: 'high', affects: ['DTXcode = 1620', 'DTSDKName = iphoneos18.2'] });
    expect(r.ios).toMatchObject({ urlSchemes: ['acmeshop', 'fb1234567890'], fileSharing: true, backgroundModes: ['location', 'remote-notification'], minimumOS: '13.0' });
    const quiet = ids(audit({ info: { UIBackgroundModes: ['remote-notification'] } }));
    expect(quiet.filter((id) => ['ios.url-schemes', 'ios.file-sharing', 'ios.background-location', 'ios.min-os', 'ios.sdk.outdated'].includes(id))).toEqual([]);
  });

  it('flags third-party login without Sign in with Apple, and third-party payments', () => {
    const files = { 'Frameworks/GoogleSignIn.framework/GoogleSignIn': 'x', 'Frameworks/Stripe.framework/Stripe': 'x' };
    const r = audit({ files });
    expect(finding(r, 'ios.login-services')).toMatchObject({ severity: 'medium', affects: ['Google Sign-In'] });
    expect(finding(r, 'ios.payments')).toMatchObject({ severity: 'medium', affects: ['Stripe'] });
    expect(ids(audit({ files, binary: { entitlements: { 'com.apple.developer.applesignin': ['Default'] } } }))).not.toContain('ios.login-services');
  });

  it('keeps reads bounded: a zip-bomb entry is skipped, an oversized Info.plist is refused', () => {
    const url = '{"url": "https://api.acme.com/v1"}';
    expect(audit({ files: { 'small.json': url } }).endpoints.map((e) => e.host)).toContain('api.acme.com');
    // 16 MB that deflates to a few KB, with the URL at the start: over the 15 MB limit for a bundle file, so not read.
    const bomb = Buffer.concat([Buffer.from(url), Buffer.alloc(16 * 1024 * 1024, 0x20)]);
    expect(audit({ files: { 'big.json': bomb } }).endpoints).toEqual([]);
    // The same entry when the ZIP claims it is 100 bytes: inflating stops at the limit instead of trusting the header.
    const lying = forgeDeclaredSize(fakeIpa({ files: { 'big.json': bomb } }), 'big.json', 100);
    expect(auditIpa({ name: 'x.ipa', data: lying }).endpoints).toEqual([]);
    expect(() => auditIpa({ name: 'x.ipa', data: zip({ 'Payload/Shop.app/Info.plist': Buffer.alloc(9 * 1024 * 1024, 0x20) }, { deflate: true }) })).toThrow(/No readable Info.plist/);
  }, 15_000);

  it('stays fast on hostile Info.plist values and dylib names (no regex backtracking)', () => {
    const longDylib = `/${'a'.repeat(100_000)}`;
    const started = Date.now();
    expect(usageIssue(`We scan receipts with the camera${'.'.repeat(200_000)}x`)).toBeUndefined();
    const r = audit({
      info: { DTSDKName: `${'1.'.repeat(100_000)}x`, NSCameraUsageDescription: `${'!'.repeat(100_000)}?` },
      binary: { dylibs: [longDylib, '/System/Library/Frameworks/Contacts.framework/Contacts'] },
    });
    expect(Date.now() - started).toBeLessThan(3000);
    expect(readMachO(encodeMachO({ dylibs: [longDylib] }))!.dylibs[0]).toHaveLength(4096);
    // The ordinary values still work.
    expect(finding(r, 'ios.usage.missing')?.affects).toEqual(['Contacts.framework → NSContactsUsageDescription']);
    expect(ids(r)).not.toContain('ios.sdk.outdated');
    expect(ids(audit({ info: { DTSDKName: 'iphoneos18.2' } }))).toContain('ios.sdk.outdated');
    expect(usageIssue('Camera access is required!!!')).toMatch(/^Generic/);
  }, 15_000);
});

describe('iOS report', () => {
  const ipaAudit = () => {
    const r = audit({
      info: { NSAppTransportSecurity: { NSAllowsArbitraryLoads: true, NSExceptionDomains: { 'legacy.acme.com': { NSExceptionAllowsInsecureHTTPLoads: true } } }, CFBundleURLTypes: [{ CFBundleURLSchemes: ['acmeshop'] }], UIBackgroundModes: ['audio'] },
      binary: { entitlements: { 'get-task-allow': false, 'aps-environment': 'production', 'com.apple.developer.associated-domains': ['applinks:acme.com'] } },
      profile: { Name: 'Acme Ad Hoc', ...TEAM, ProvisionedDevices: DEVICES, ExpirationDate: new Date('2027-03-01T00:00:00Z') },
      privacyManifest: false,
    });
    return { ...r, id: 'aud_ios', projectId: 'p', createdAt: '2026-12-08T12:00:00Z', source: { kind: 'file' as const, path: '/Shop.ipa', files: ['Shop.ipa'] } };
  };

  it('renders iOS build details in the Markdown report', () => {
    const md = auditMarkdown(ipaAudit());
    expect(md).toContain('# Build audit — com.acme.shop 1.2.0 (42)');
    for (const line of [
      '| Bundle ID | com.acme.shop |',
      '| Version (build) | 1.2.0 (42) |',
      '| Minimum iOS · devices | 16.0 · iPhone, iPad |',
      '| Distribution | ad-hoc |',
      '| Encrypted | no |',
      '| Provisioning profile | Acme Ad Hoc · Acme Corp (ABCDE12345) · expires 2027-03-01 · 2 devices |',
      '| Push environment | production |',
      '| App Transport Security | arbitrary loads ALLOWED · plain HTTP or old TLS for: legacy.acme.com |',
      '| URL schemes | acmeshop |',
      '| Associated domains | applinks:acme.com |',
      '| Privacy manifest | MISSING |',
      '| Background modes | audio |',
      '| Architectures | arm64 · 0 embedded frameworks |',
    ]) expect(md).toContain(line);
    expect(md).not.toMatch(/min \/ target \/ compile SDK|16 KB pages|\| Signing \|/);
    expect(md).toContain('developer.apple.com/documentation/bundleresources/privacy-manifest-files');
  });

  it('renders the iOS agent brief', () => {
    const brief = auditBrief(ipaAudit());
    const [first, , third] = brief.split('\n');
    expect(first).toBe('Build audit aud_ios — com.acme.shop 1.2.0 (42) · Native (Objective-C) · iOS 16.0+ · ad-hoc');
    expect(third).toBe('IOS: profile Acme Ad Hoc (ABCDE12345) expires 2027-03-01, 2 devices · push production · ATS arbitrary loads ALLOWED · plain HTTP or old TLS for: legacy.acme.com · URL schemes acmeshop · associated domains applinks:acme.com · privacy manifest MISSING · background modes audio · file sharing off');
    expect(brief).toContain('[ios.privacy-manifest.missing] HIGH');
    expect(brief).not.toContain('min/target SDK');
  });

  it('says plainly when an encrypted build was not scanned', () => {
    const r = audit({ binary: { encrypted: true } });
    const a = { ...r, id: 'aud_enc', projectId: 'p', createdAt: '2026-12-08T12:00:00Z', source: { kind: 'file' as const, path: '/Shop.ipa', files: ['Shop.ipa'] } };
    expect(auditMarkdown(a)).toContain('| Encrypted | yes (App Store / TestFlight): code strings were not scanned |');
    expect(auditBrief(a).split('\n')[0]).toContain('· ENCRYPTED (code not scanned)');
    expect(auditMarkdown(a)).toContain('| Provisioning profile | none |');
  });
});
