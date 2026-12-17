import { Buffer } from "node:buffer";
import { env } from "../lib/env.ts";
import { AUTH } from "../lib/constants.ts";
import { sha256 } from "../lib/crypto.ts";

/**
 * The permit: a short statement, signed with the server's Ed25519 key, that the desktop app keeps
 * so it can start while the server is out of reach, and so a fake server cannot unlock it. The app
 * holds the public key(s) and checks the signature, the user, the session and `offline_until`
 * against its own clock (packages/shared/src/access.ts).
 *
 * Format: base64url(JSON payload) "." base64url(Ed25519 signature over the first part).
 * It carries no secret: it does not let anyone call the API.
 */

export interface PermitPayload {
  v: 1;
  typ: "mobpilot-permit";
  /** Key id: first 16 hex chars of the SHA-256 of the public key (SPKI DER). */
  kid: string;
  sub: string;
  sid: string;
  email: string;
  name: string;
  /** Server time when issued (ms since epoch). */
  iat: number;
  /** The app may keep working without the server until this time (ms since epoch). */
  offline_until: number;
  must_change_password: boolean;
}

/** DER prefix of an Ed25519 SubjectPublicKeyInfo; the 32-byte key follows. */
export const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

type LoadedKey = { privateKey: CryptoKey; kid: string; spki: Buffer };
let loading: Promise<LoadedKey | null> | undefined;

const load = async (): Promise<LoadedKey | null> => {
  const raw = env.PERMIT_PRIVATE_KEY;
  if (!raw) return null;
  let privateKey: CryptoKey;
  try {
    privateKey = await crypto.subtle.importKey("pkcs8", Buffer.from(raw, "base64"), { name: "Ed25519" }, true, ["sign"]);
  } catch {
    // Never echo the value: it is the signing key.
    throw new Error("Invalid configuration (PERMIT_PRIVATE_KEY: not a base64 PKCS#8 Ed25519 key).");
  }
  const jwk = await crypto.subtle.exportKey("jwk", privateKey);
  if (!jwk.x) throw new Error("Invalid configuration (PERMIT_PRIVATE_KEY: no public part).");
  const spki = Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(jwk.x, "base64url")]);
  return { privateKey, kid: sha256(spki).slice(0, 16), spki };
};

const loadKey = () => {
  loading ??= load().catch((error) => {
    loading = undefined;
    throw error;
  });
  return loading;
};

/** For tests: reads PERMIT_PRIVATE_KEY again at the next use. */
export const resetPermitKey = () => {
  loading = undefined;
};

/** The public key the desktop app needs (base64 SPKI DER), or null when no key is set. */
export const permitPublicKey = async (): Promise<string | null> => {
  const k = await loadKey();
  return k ? k.spki.toString("base64") : null;
};

/** Signs a permit, or returns null when the server has no permit key. */
export const issuePermit = async (input: {
  userUuid: string;
  sessionUuid: string;
  email: string;
  name: string;
  mustChangePassword: boolean;
}): Promise<string | null> => {
  const k = await loadKey();
  if (!k) return null;
  const now = Date.now();
  const payload: PermitPayload = {
    v: 1,
    typ: "mobpilot-permit",
    kid: k.kid,
    sub: input.userUuid,
    sid: input.sessionUuid,
    email: input.email,
    name: input.name,
    iat: now,
    offline_until: now + Math.min(AUTH.offlineGraceDays, AUTH.permitTtlDays) * 86_400_000,
    must_change_password: input.mustChangePassword,
  };
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signature = await crypto.subtle.sign({ name: "Ed25519" }, k.privateKey, new TextEncoder().encode(body));
  return `${body}.${Buffer.from(signature).toString("base64url")}`;
};
