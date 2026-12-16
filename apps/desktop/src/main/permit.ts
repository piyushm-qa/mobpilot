import { createHash, createPublicKey, verify, type KeyObject } from 'node:crypto';
import type { PermitClaims } from '@mobpilot/shared';

/**
 * Checks the permit the office server signs at sign-in and at every check
 * (apps/new_api/src/services/permitService.ts): base64url(JSON) "." base64url(Ed25519 signature).
 * Only a permit signed by one of the public keys built into the app is accepted, so a fake server on
 * the office network cannot unlock MobPilot. The permit holds no secret.
 */

export interface TrustedKey { key: KeyObject; kid: string }

const B64URL = /^[A-Za-z0-9_-]+$/;

/** The public keys from the build (base64 SPKI DER, Ed25519). A key that does not load is left out. */
export function trustedKeys(spkiBase64: string[]): TrustedKey[] {
  const out: TrustedKey[] = [];
  for (const raw of spkiBase64) {
    try {
      const der = Buffer.from(raw.trim(), 'base64');
      const key = createPublicKey({ key: der, format: 'der', type: 'spki' });
      if (key.asymmetricKeyType !== 'ed25519') continue;
      out.push({ key, kid: createHash('sha256').update(der).digest('hex').slice(0, 16) });
    } catch { /* not a key: skipped */ }
  }
  return out;
}

const isText = (v: unknown, max = 320): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/**
 * The permit's claims when its signature, format and fields are right, else null. `receivedAt` is this
 * computer's clock now. `expect` pins the user and session it must be for (a check of a saved session).
 */
export function verifyPermit(permit: unknown, keys: TrustedKey[], receivedAt: number, expect?: { userId: string; sessionId: string }): PermitClaims | null {
  if (typeof permit !== 'string' || permit.length > 4096) return null;
  const parts = permit.split('.');
  if (parts.length !== 2 || !B64URL.test(parts[0]!) || !B64URL.test(parts[1]!)) return null;
  const [body, signature] = parts as [string, string];
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!payload || typeof payload !== 'object') return null;
  const key = keys.find((k) => k.kid === payload['kid']);
  if (!key) return null;
  let ok = false;
  try {
    ok = verify(null, Buffer.from(body, 'utf8'), key.key, Buffer.from(signature, 'base64url'));
  } catch {
    ok = false;
  }
  if (!ok) return null;
  const { v, typ, sub, sid, email, name, iat, offline_until: until, must_change_password: mustChange } = payload;
  if (v !== 1 || typ !== 'mobpilot-permit') return null;
  if (!isText(sub, 64) || !isText(sid, 64) || !isText(email) || typeof name !== 'string' || name.length > 200) return null;
  if (!isTime(iat) || !isTime(until) || until < iat || typeof mustChange !== 'boolean') return null;
  if (expect && (expect.userId !== sub || expect.sessionId !== sid)) return null;
  return { userId: sub, sessionId: sid, email, name, issuedAt: iat, offlineUntil: until, mustChangePassword: mustChange, receivedAt };
}
