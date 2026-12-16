import { createHash, createPrivateKey, createPublicKey, KeyObject, sign } from "crypto";
import envs from "../utils/envConfig";
import { AUTH } from "../utils/authConfig";
import { clock } from "../utils/clock";

/**
 * The permit: a short statement, signed with the server's Ed25519 key, that the desktop app keeps
 * so it can start while the server is out of reach, and so a fake server on the office network
 * cannot unlock it. The app holds the public key(s) and checks the signature, the user, the
 * session and `offline_until` against its own clock (packages/shared/src/access.ts).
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

let key: { privateKey: KeyObject; kid: string } | null | undefined;

const loadKey = () => {
  if (key !== undefined) return key;
  const raw = envs.PERMIT_PRIVATE_KEY.trim();
  if (!raw) {
    key = null;
    return key;
  }
  let privateKey: KeyObject;
  try {
    privateKey = createPrivateKey({ key: Buffer.from(raw, "base64"), format: "der", type: "pkcs8" });
  } catch {
    // Never echo the value: it is the signing key.
    throw new Error("Invalid configuration (PERMIT_PRIVATE_KEY: not a base64 PKCS#8 key). Run npm run keys:permit.");
  }
  if (privateKey.asymmetricKeyType !== "ed25519") {
    throw new Error("Invalid configuration (PERMIT_PRIVATE_KEY: must be an Ed25519 key). Run npm run keys:permit.");
  }
  const spki = createPublicKey(privateKey).export({ format: "der", type: "spki" });
  key = { privateKey, kid: createHash("sha256").update(spki).digest("hex").slice(0, 16) };
  return key;
};

/** Checks the key at start-up, so a bad value stops the server instead of the first sign-in. */
export const assertPermitKey = () => {
  loadKey();
};

/** The public key the desktop app needs (base64 SPKI DER), or null when no key is set. */
export const permitPublicKey = (): string | null => {
  const k = loadKey();
  return k ? createPublicKey(k.privateKey).export({ format: "der", type: "spki" }).toString("base64") : null;
};

/** Signs a permit, or returns null when the server has no permit key (SaaS website setups). */
export const issuePermit = (input: {
  userUuid: string;
  sessionUuid: string;
  email: string;
  name: string;
  mustChangePassword: boolean;
}): string | null => {
  const k = loadKey();
  if (!k) return null;
  const now = clock.now().getTime();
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
  const signature = sign(null, Buffer.from(body, "utf8"), k.privateKey).toString("base64url");
  return `${body}.${signature}`;
};

/** Tests only: forget the cached key after changing envs.PERMIT_PRIVATE_KEY. */
export const resetPermitKeyForTests = () => {
  key = undefined;
};
