import { verify } from 'node:crypto';
import { compareVersions, parseVersion } from '@mobpilot/shared';
import type { TrustedKey } from '../permit';

/**
 * A release is accepted only from its signed manifest (scripts/release-sign.mjs), never from what the
 * office server says about it: the server and the network may be wrong, the release key can't be.
 */

export type InstallerKind = 'nsis' | 'deb';

export interface ReleaseManifest {
  v: 1;
  product: 'mobpilot';
  platform: 'win32' | 'linux';
  arch: 'x64' | 'arm64';
  kind: InstallerKind;
  version: string;
  file: string;
  size: number;
  sha512: string;
  released_at?: string;
}

/** What the office server offers (GET /api/app/update → data.release). */
export interface ReleaseOffer {
  version: string;
  updateType: 'optional' | 'required';
  notes: string | null;
  size: number;
  sha512: string;
  manifest: string;
  signature: string;
  downloadPath: string;
}

export interface BuildInfo {
  platform: string;
  arch: string;
  kind: InstallerKind;
  /** The running version: only a newer release is accepted, so an old one can't be offered again. */
  current: string;
}

export type OfferRefusal = 'signature' | 'manifest' | 'wrong_build' | 'not_newer' | 'mismatch';

const SHA512 = /^[0-9a-f]{128}$/;
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
/** The only download path the app follows, on the office server itself. */
const DOWNLOAD_PATH = /^\/api\/app\/releases\/[0-9a-f-]{36}\/file$/;
const MAX_MANIFEST = 4096;
const EXTENSION: Record<InstallerKind, string> = { nsis: '.exe', deb: '.deb' };

const str = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;

/** Reads the server's offer; null when it is not the shape the app expects. */
export function parseOffer(raw: unknown): ReleaseOffer | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (!str(r['version'], 40) || !str(r['manifest'], MAX_MANIFEST) || !str(r['signature'], 200) || !str(r['download_path'], 200)) return null;
  if (!str(r['sha512'], 128) || typeof r['size_bytes'] !== 'number') return null;
  if (r['update_type'] !== 'optional' && r['update_type'] !== 'required') return null;
  if (!DOWNLOAD_PATH.test(r['download_path'])) return null;
  const notes = typeof r['notes'] === 'string' ? r['notes'].slice(0, 4000) : null;
  return {
    version: r['version'], updateType: r['update_type'], notes, size: r['size_bytes'], sha512: r['sha512'],
    manifest: r['manifest'], signature: r['signature'], downloadPath: r['download_path'],
  };
}

function readManifest(text: string): ReleaseManifest | null {
  let m: Record<string, unknown>;
  try { m = JSON.parse(text) as Record<string, unknown>; } catch { return null; }
  if (!m || typeof m !== 'object' || Array.isArray(m)) return null;
  if (m['v'] !== 1 || m['product'] !== 'mobpilot') return null;
  if (m['platform'] !== 'win32' && m['platform'] !== 'linux') return null;
  if (m['arch'] !== 'x64' && m['arch'] !== 'arm64') return null;
  if (m['kind'] !== 'nsis' && m['kind'] !== 'deb') return null;
  if (!parseVersion(m['version'])) return null;
  if (typeof m['file'] !== 'string' || !FILE_NAME.test(m['file']) || !m['file'].toLowerCase().endsWith(EXTENSION[m['kind']])) return null;
  if (typeof m['size'] !== 'number' || !Number.isSafeInteger(m['size']) || m['size'] < 1) return null;
  if (typeof m['sha512'] !== 'string' || !SHA512.test(m['sha512'])) return null;
  return m as unknown as ReleaseManifest;
}

/** Accepts the offer only when a release key signed it, it is for this build, and it is newer than the running version. */
export function checkOffer(offer: ReleaseOffer, keys: TrustedKey[], build: BuildInfo):
  { ok: true; manifest: ReleaseManifest } | { ok: false; reason: OfferRefusal } {
  const signature = Buffer.from(offer.signature, 'base64');
  const data = Buffer.from(offer.manifest, 'utf8');
  const signed = signature.length === 64 && keys.some((k) => {
    try { return verify(null, data, k.key, signature); } catch { return false; }
  });
  if (!signed) return { ok: false, reason: 'signature' };
  const manifest = readManifest(offer.manifest);
  if (!manifest) return { ok: false, reason: 'manifest' };
  if (manifest.platform !== build.platform || manifest.arch !== build.arch || manifest.kind !== build.kind) return { ok: false, reason: 'wrong_build' };
  const newer = compareVersions(manifest.version, build.current);
  if (newer === null || newer <= 0) return { ok: false, reason: 'not_newer' };
  // The server's own fields must agree with what was signed; a difference means something changed on the way.
  if (offer.version !== manifest.version || offer.size !== manifest.size || offer.sha512 !== manifest.sha512) return { ok: false, reason: 'mismatch' };
  return { ok: true, manifest };
}
