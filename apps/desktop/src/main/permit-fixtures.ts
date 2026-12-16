import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';

/** Tests only. */
/** A key pair and a permit signed the way the office server signs it (apps/new_api/src/services/permitService.ts). */
export function permitKey() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const spki = publicKey.export({ format: 'der', type: 'spki' });
  const kid = createHash('sha256').update(spki).digest('hex').slice(0, 16);
  return { privateKey, spki: spki.toString('base64'), kid };
}

export function signPermit(k: { privateKey: KeyObject; kid: string }, over: Record<string, unknown> = {}): string {
  const iat = Date.parse('2026-12-16T09:00:00Z');
  const payload = {
    v: 1, typ: 'mobpilot-permit', kid: k.kid, sub: 'u1', sid: 's1', email: 'asha.rao@example.test', name: 'Asha Rao',
    iat, offline_until: iat + 7 * 86_400_000, must_change_password: false, ...over,
  };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `${body}.${sign(null, Buffer.from(body, 'utf8'), k.privateKey).toString('base64url')}`;
}
