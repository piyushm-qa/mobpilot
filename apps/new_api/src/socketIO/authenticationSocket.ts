import { NextFunction } from "express";
import { Socket } from "socket.io";
import * as jwt from "jsonwebtoken";
import { RequestUserType } from "../types/users";
import { findOneUser } from "../repositories/UserRepository";

export interface SocketAttribute extends Socket {
  decoded: RequestUserType | null;
}

export const authenticateSocketUser = async (
  socket: SocketAttribute,
  queryToken: string,
  next: NextFunction
): Promise<void> => {
  try {
    if (!process.env.JWT_SECRET) {
      return next(new Error("JWT secret not configured"));
    }

    jwt.verify(
      queryToken,
      process.env.JWT_SECRET,
      async (err: any, decoded: any) => {
        if (err) {
          console.error("JWT verification error:", err.message);
          return next(new Error("Authentication error"));
        }

        if (!decoded || !decoded.id) {
          return next(new Error("Invalid token payload"));
        }

        try {
          const user = await findOneUser({
            where: { id: decoded.id },
          });

          if (!user) {
            return next(new Error("User not found"));
          }

          // Check user status - same as auth middleware
          if (user.is_active === false) {
            return next(
              new Error(
                "Your account is not active. Please verify your account."
              )
            );
          }

          console.log("Socket user authenticated:", user.id);
          socket.decoded = user;
          next();
        } catch (dbError) {
          console.error(
            "Database error during socket authentication:",
            dbError
          );
          return next(new Error("Authentication failed"));
        }
      }
    );
  } catch (error) {
    console.error("Socket authentication error:", error);
    return next(new Error("Authentication failed"));
  }
};
