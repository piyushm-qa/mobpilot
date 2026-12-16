import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { trustedKeys, verifyPermit } from './permit';
import { permitKey, signPermit } from './permit-fixtures';

const NOW = Date.parse('2026-12-16T09:00:05Z');

describe('verifyPermit', () => {
  const office = permitKey();
  const keys = trustedKeys([office.spki]);

  it("accepts a permit signed with the office server's key", () => {
    expect(verifyPermit(signPermit(office), keys, NOW)).toEqual({
      userId: 'u1', sessionId: 's1', email: 'asha.rao@example.test', name: 'Asha Rao',
      issuedAt: Date.parse('2026-12-16T09:00:00Z'), offlineUntil: Date.parse('2026-12-23T09:00:00Z'), mustChangePassword: false, receivedAt: NOW,
    });
  });

  it('accepts either of two built-in keys, so the server key can be replaced', () => {
    const next = permitKey();
    expect(verifyPermit(signPermit(next), trustedKeys([office.spki, next.spki]), NOW)?.userId).toBe('u1');
  });

  it('refuses a permit from a server with another key, even when it names a trusted key id', () => {
    const fake = permitKey();
    expect(verifyPermit(signPermit(fake), keys, NOW)).toBeNull();
    expect(verifyPermit(signPermit({ privateKey: fake.privateKey, kid: office.kid }), keys, NOW)).toBeNull();
  });

  it('refuses a permit whose text was changed after signing', () => {
    const [body, sig] = signPermit(office).split('.') as [string, string];
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Record<string, unknown>;
    const longer = Buffer.from(JSON.stringify({ ...payload, offline_until: (payload['offline_until'] as number) + 365 * 86_400_000 })).toString('base64url');
    expect(verifyPermit(`${longer}.${sig}`, keys, NOW)).toBeNull();
  });

  it('refuses a permit for another person or session than the saved one', () => {
    const p = signPermit(office);
    expect(verifyPermit(p, keys, NOW, { userId: 'u1', sessionId: 's1' })).not.toBeNull();
    expect(verifyPermit(p, keys, NOW, { userId: 'u2', sessionId: 's1' })).toBeNull();
    expect(verifyPermit(p, keys, NOW, { userId: 'u1', sessionId: 's9' })).toBeNull();
  });

  it('refuses malformed permits and wrong fields', () => {
    for (const bad of [undefined, '', 'abc', 'a.b.c', `${signPermit(office)}x!`, 'x'.repeat(5000)]) expect(verifyPermit(bad, keys, NOW)).toBeNull();
    expect(verifyPermit(signPermit(office, { typ: 'other' }), keys, NOW)).toBeNull();
    expect(verifyPermit(signPermit(office, { v: 2 }), keys, NOW)).toBeNull();
    expect(verifyPermit(signPermit(office, { must_change_password: 'no' }), keys, NOW)).toBeNull();
    expect(verifyPermit(signPermit(office, { offline_until: 1 }), keys, NOW)).toBeNull();
  });

  it('leaves out built-in values that are not Ed25519 public keys', () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 1024 }).publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
    expect(trustedKeys(['not a key', rsa, office.spki])).toHaveLength(1);
  });
});
