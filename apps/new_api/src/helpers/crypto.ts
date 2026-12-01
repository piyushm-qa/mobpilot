import { createHash, randomBytes } from "crypto";

/** 256-bit random token for email links and refresh tokens. Only its SHA-256 is ever stored. */
export const randomToken = (): string => randomBytes(32).toString("base64url");

export const sha256 = (value: string): string => createHash("sha256").update(value).digest("hex");
