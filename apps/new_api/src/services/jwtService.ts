import jwt from "jsonwebtoken";
import { randomUUID } from "crypto";
import envs from "../utils/envConfig";
import { createError } from "../helpers/common";

/**
 * Admin-panel tokens. They carry their own audience so a member (SaaS user) token can never be
 * used on admin routes, and the other way round (.claude/docs/sessions-and-tokens.md:243).
 */
export const ADMIN_TOKEN_ISSUER = "mobpilot-api";
export const ADMIN_TOKEN_AUDIENCE = "mobpilot-admin";

interface JWTPayload {
  id: number;
  email: string;
  first_name: string;
  last_name: string;
  is_verified: boolean;
}

interface TokenResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
}

export const generateAccessToken = (payload: JWTPayload): TokenResponse => {
  try {
    if (!envs.JWT_SECRET) {
      throw createError(
        "JWT_SECRET is not configured",
        "MISSING_JWT_SECRET",
        500
      );
    }

    const expiresIn = 24 * 60 * 60; // 24 hours in seconds

    const access_token = jwt.sign(
      {
        id: payload.id,
        email: payload.email,
        first_name: payload.first_name,
        last_name: payload.last_name,
        is_verified: payload.is_verified,
        type: "access",
      },
      envs.JWT_SECRET,
      {
        algorithm: "HS256",
        expiresIn,
        issuer: ADMIN_TOKEN_ISSUER,
        audience: ADMIN_TOKEN_AUDIENCE,
        jwtid: randomUUID(),
      }
    );

    return {
      access_token,
      token_type: "Bearer",
      expires_in: expiresIn,
    };
  } catch (error) {
    console.error("Error generating JWT token:", error);
    throw createError(
      "Failed to generate access token",
      "TOKEN_GENERATION_FAILED",
      500
    );
  }
};

export const verifyToken = (token: string): JWTPayload => {
  try {
    if (!envs.JWT_SECRET) {
      throw createError(
        "JWT_SECRET is not configured",
        "MISSING_JWT_SECRET",
        500
      );
    }

    const decoded = jwt.verify(token, envs.JWT_SECRET, {
      algorithms: ["HS256"],
      issuer: ADMIN_TOKEN_ISSUER,
      audience: ADMIN_TOKEN_AUDIENCE,
    }) as any;

    if (decoded.type !== "access") {
      throw createError("Invalid token type", "INVALID_TOKEN_TYPE", 401);
    }

    return {
      id: decoded.id,
      email: decoded.email,
      first_name: decoded.first_name,
      last_name: decoded.last_name,
      is_verified: decoded.is_verified,
    };
  } catch (error: any) {
    console.error("Error verifying JWT token:", error);

    if (error.name === "TokenExpiredError") {
      throw createError("Token has expired", "TOKEN_EXPIRED", 401);
    } else if (error.name === "JsonWebTokenError") {
      throw createError("Invalid token", "INVALID_TOKEN", 401);
    }

    throw createError(
      "Token verification failed",
      "TOKEN_VERIFICATION_FAILED",
      401
    );
  }
};

export const extractTokenFromHeader = (authHeader: string): string => {
  if (!authHeader) {
    throw createError(
      "Authorization header is required",
      "MISSING_AUTH_HEADER",
      401
    );
  }

  const parts = authHeader.split(" ");
  if (parts.length !== 2 || parts[0] !== "Bearer") {
    throw createError(
      "Invalid authorization header format. Expected: Bearer <token>",
      "INVALID_AUTH_HEADER_FORMAT",
      401
    );
  }

  return parts[1];
};
