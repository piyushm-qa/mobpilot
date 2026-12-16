import { createHash, randomBytes, randomInt } from "crypto";

/** 256-bit random token for email links and refresh tokens. Only its SHA-256 is ever stored. */
export const randomToken = (): string => randomBytes(32).toString("base64url");

export const sha256 = (value: string): string => createHash("sha256").update(value).digest("hex");

/**
 * Characters of a temporary password: no look-alikes (0/O/o, 1/l/I, 5/S, 2/Z, 8/B), so it can be
 * typed from a printed or spoken mail without mistakes.
 */
const TEMP_PASSWORD_ALPHABET = "abcdefghijkmnpqrstuvwxyzACDEFGHJKLMNPQRTUVWXY34679";

/**
 * A temporary password from the system's secure random source (crypto.randomInt, no modulo
 * bias). 14 characters from 50 gives about 79 bits. Never logged or stored in plain text.
 */
export const temporaryPassword = (length = 14): string => {
  let out = "";
  for (let i = 0; i < length; i++) out += TEMP_PASSWORD_ALPHABET[randomInt(TEMP_PASSWORD_ALPHABET.length)];
  return out;
};
