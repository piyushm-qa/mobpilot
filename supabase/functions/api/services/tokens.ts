import { jwtVerify, SignJWT } from "jose";
import { env } from "../lib/env.ts";
import { ADMIN_TOKEN_AUDIENCE, AUTH, MEMBER_TOKEN_AUDIENCE, PORTAL_TOKEN_AUDIENCE, type SessionClient, TOKEN_ISSUER } from "../lib/constants.ts";

export interface MemberClaims {
  userUuid: string;
  sessionUuid: string;
}

/** Which kind of access token: a MobPilot account's, the admin panel's or the organization portal's. */
export type TokenAudience = "member" | "admin" | "portal";
const AUDIENCE: Record<TokenAudience, string> = { member: MEMBER_TOKEN_AUDIENCE, admin: ADMIN_TOKEN_AUDIENCE, portal: PORTAL_TOKEN_AUDIENCE };

/** The audience of a session's access tokens: each panel's tokens work only on its own routes. */
export const audienceOf = (client: SessionClient): TokenAudience =>
  client === "admin_web" ? "admin" : client === "portal_web" ? "portal" : "member";

let secret: Uint8Array | undefined;
const key = () => (secret ??= new TextEncoder().encode(env.JWT_SECRET));

/**
 * Access tokens for MobPilot accounts: HS256, 15 minutes, issuer and audience signed and verified,
 * a jti on every token. The audience differs from admin-panel tokens, so neither can be used on the
 * other's routes. The session in `sid` is checked on every request as well. These are MobPilot's
 * own tokens, not Supabase Auth's: the function checks them itself (verify_jwt is off).
 */
export const issueAccessToken = async (
  claims: MemberClaims,
  audience: TokenAudience = "member",
): Promise<{ token: string; expiresIn: number }> => {
  const iat = Math.floor(Date.now() / 1000);
  const token = await new SignJWT({ typ: "access", sid: claims.sessionUuid })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuedAt(iat)
    .setExpirationTime(iat + AUTH.accessTokenTtlSec)
    .setIssuer(TOKEN_ISSUER)
    .setAudience(AUDIENCE[audience])
    .setSubject(claims.userUuid)
    .setJti(crypto.randomUUID())
    .sign(key());
  return { token, expiresIn: AUTH.accessTokenTtlSec };
};

/** Null for any invalid, expired, unsigned, wrong-algorithm, wrong-audience or wrong-type token. */
export const verifyAccessToken = async (token: string, audience: TokenAudience = "member"): Promise<MemberClaims | null> => {
  try {
    const { payload } = await jwtVerify(token, key(), {
      algorithms: ["HS256"],
      issuer: TOKEN_ISSUER,
      audience: AUDIENCE[audience],
    });
    if (payload.typ !== "access" || typeof payload.sub !== "string" || typeof payload.sid !== "string") return null;
    if (!UUID.test(payload.sub) || !UUID.test(payload.sid)) return null;
    return { userUuid: payload.sub, sessionUuid: payload.sid };
  } catch {
    return null;
  }
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Reads "Bearer <token>" from the Authorization header. */
export const bearerToken = (header: string | undefined): string => {
  if (!header?.startsWith("Bearer ")) return "";
  return header.slice(7).trim();
};
