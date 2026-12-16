import jwt from "jsonwebtoken";
import { randomUUID } from "crypto";
import envs from "../utils/envConfig";
import { ADMIN_TOKEN_AUDIENCE, AUTH, MEMBER_TOKEN_AUDIENCE, MEMBER_TOKEN_ISSUER } from "../utils/authConfig";
import { clock } from "../utils/clock";

export interface MemberClaims {
  userUuid: string;
  sessionUuid: string;
}

/** Which kind of access token: a MobPilot account's, or the admin panel's. */
export type TokenAudience = "member" | "admin";
const AUDIENCE: Record<TokenAudience, string> = { member: MEMBER_TOKEN_AUDIENCE, admin: ADMIN_TOKEN_AUDIENCE };

/**
 * Access tokens for MobPilot accounts: HS256, 15 minutes, issuer and audience signed and
 * verified, a jti on every token. The audience differs from admin-panel tokens, so neither can be
 * used on the other's routes. The session in `sid` is checked on every request as well.
 */
export const issueAccessToken = (
  claims: MemberClaims,
  audience: TokenAudience = "member"
): { token: string; expiresIn: number } => {
  // iat (and so exp) come from the same clock the verifier uses.
  const iat = Math.floor(clock.now().getTime() / 1000);
  const token = jwt.sign({ typ: "access", sid: claims.sessionUuid, iat }, envs.JWT_SECRET, {
    algorithm: "HS256",
    expiresIn: AUTH.accessTokenTtlSec,
    issuer: MEMBER_TOKEN_ISSUER,
    audience: AUDIENCE[audience],
    subject: claims.userUuid,
    jwtid: randomUUID(),
  });
  return { token, expiresIn: AUTH.accessTokenTtlSec };
};

/** Null for any invalid, expired, unsigned, wrong-algorithm, wrong-audience or wrong-type token. */
export const verifyAccessToken = (
  token: string,
  now: Date = new Date(),
  audience: TokenAudience = "member"
): MemberClaims | null => {
  try {
    const payload = jwt.verify(token, envs.JWT_SECRET, {
      algorithms: ["HS256"],
      issuer: MEMBER_TOKEN_ISSUER,
      audience: AUDIENCE[audience],
      clockTimestamp: Math.floor(now.getTime() / 1000),
    }) as jwt.JwtPayload;
    if (payload.typ !== "access" || typeof payload.sub !== "string" || typeof payload.sid !== "string") return null;
    return { userUuid: payload.sub, sessionUuid: payload.sid };
  } catch {
    return null;
  }
};
