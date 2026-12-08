import { describe, expect, it } from 'vitest';
import { auditIpa } from './ipa';
import { fakeIpa, zip } from './testing';
import { Zip } from './zip';

const FILES = { 'a.txt': 'alpha', 'dir/b.bin': Buffer.from([0, 1, 2, 3, 255]), 'c.json': JSON.stringify({ x: 'y'.repeat(5000) }) };

describe('ZIP reader', () => {
  it('reads a ZIP64 archive the same as a classic one', () => {
    for (const deflate of [false, true]) {
      const classic = new Zip(zip(FILES, { deflate }));
      const z64 = new Zip(zip(FILES, { deflate, zip64: true }));
      expect(z64.names()).toEqual(classic.names());
      for (const name of classic.names()) expect(z64.read(name)?.equals(classic.read(name)!)).toBe(true);
    }
  });

  it('audits a ZIP64 iPhone build the same as a classic one', () => {
    const o = { profile: { Name: 'QA', ProvisionedDevices: ['00008110-001A2C3E0E12801E'], ExpirationDate: new Date('2030-01-01T00:00:00Z') }, binary: { strings: ['https://api.acme.example/v1/orders'] } };
    const strip = (r: ReturnType<typeof auditIpa>) => ({ ...r, app: { ...r.app, sizeBytes: 0 } });
    expect(strip(auditIpa({ name: 'Shop.ipa', data: fakeIpa({ ...o, zip64: true }) }))).toEqual(strip(auditIpa({ name: 'Shop.ipa', data: fakeIpa(o) })));
  });

  it('skips an entry whose ZIP64 values are missing instead of reading the wrong bytes', () => {
    const buf = zip({ 'a.txt': 'alpha' }, { zip64: true });
    // Cut the ZIP64 extra field short: the entry can no longer be located.
    const cd = buf.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    buf.writeUInt16LE(4, cd + 46 + 'a.txt'.length + 2);
    expect(new Zip(buf).read('a.txt')).toBeUndefined();
  });
});
