import { NextFunction } from "express";
import { Socket } from "socket.io";
import { verifyAccessToken } from "../services/memberTokenService";
import { authenticateSession } from "../services/sessionService";
import { clock } from "../utils/clock";

export interface SocketUser {
  id: string;
  uuid: string;
}

export interface SocketAttribute extends Socket {
  decoded: SocketUser | null;
}

/**
 * Same check as the member API (middlewares/memberAuth.ts): a member access token for a live
 * session of an active account. The old check accepted any token signed with JWT_SECRET that had
 * an `id`, including admin tokens, and never looked at the session.
 */
export const authenticateSocketUser = async (socket: SocketAttribute, queryToken: string, next: NextFunction): Promise<void> => {
  try {
    const claims = verifyAccessToken(queryToken, clock.now(), "member");
    if (!claims) return next(new Error("Authentication error"));
    const result = await authenticateSession(claims);
    if (result.kind !== "ok") return next(new Error("Authentication error"));
    if (result.user.get("temp_password_expires_at")) return next(new Error("Authentication error"));
    socket.decoded = { id: String(result.user.get("id")), uuid: result.user.get("uuid") };
    return next();
  } catch (error) {
    console.error("Socket authentication error:", error);
    return next(new Error("Authentication failed"));
  }
};
