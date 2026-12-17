import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { Buffer } from "node:buffer";

/** 256-bit random token for email links, refresh tokens and challenges. Only its SHA-256 is stored. */
export const randomToken = (): string => randomBytes(32).toString("base64url");

export const sha256 = (value: string | Uint8Array): string => createHash("sha256").update(value).digest("hex");

/** Equal hex digests, compared in constant time. */
export const sameHex = (a: string, b: string): boolean => {
  const x = Buffer.from(a, "hex");
  const y = Buffer.from(b, "hex");
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
};

/** Equal strings, compared in constant time (their SHA-256 digests, so lengths don't leak). */
export const sameSecret = (a: string, b: string): boolean =>
  timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());

/**
 * Characters of a temporary password: no look-alikes (0/O/o, 1/l/I, 5/S, 2/Z, 8/B), so it can be
 * typed from a printed or spoken mail without mistakes.
 */
const TEMP_PASSWORD_ALPHABET = "abcdefghijkmnpqrstuvwxyzACDEFGHJKLMNPQRTUVWXY34679";

/** 14 characters from 50 gives about 79 bits. Never logged or stored in plain text. */
export const temporaryPassword = (length = 14): string => {
  let out = "";
  for (let i = 0; i < length; i++) out += TEMP_PASSWORD_ALPHABET[randomInt(TEMP_PASSWORD_ALPHABET.length)];
  return out;
};

export const sixDigits = () => String(randomInt(0, 1_000_000)).padStart(6, "0");
