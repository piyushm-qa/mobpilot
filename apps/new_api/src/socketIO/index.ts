import { Server } from "socket.io";
import { NextFunction } from "express";
import {
  authenticateSocketUser,
  SocketAttribute,
} from "./authenticationSocket";

declare global {
  var io: Server;
}

export const initializeSocketIO = (io: Server) => {
  global.io = io;

  io.use(async (socket: SocketAttribute, next: NextFunction) => {
    try {
      let queryToken = socket.handshake.auth?.token
        ?.toString()
        ?.replace("Bearer ", "");

      if (!queryToken) {
        queryToken = socket.handshake.query?.token
          ?.toString()
          ?.replace("Bearer ", "");
      }

      if (!queryToken) {
        return next(new Error("Authentication token required"));
      }

      await authenticateSocketUser(socket, queryToken, next);
    } catch (error) {
      console.error("Socket middleware error:", error);
      return next(new Error("Authentication error"));
    }
  });

  io.on("connection", async (socket: SocketAttribute) => {
    try {
      if (!socket.decoded) {
        console.error("Socket connected without decoded user");
        socket.disconnect();
        return;
      }

      const userId = socket.decoded.id;
      console.log(`User ${userId} connected with socket ID: ${socket.id}`);

      // Join user to their personal room for notifications
      socket.join(`user-${userId}`);

      // Handle joining specific rooms
      socket.on("join-room", (data: { roomId: string }) => {
        try {
          if (data.roomId) {
            socket.join(data.roomId);
            console.log(`User ${userId} joined room: ${data.roomId}`);

            socket.emit("room-joined", {
              roomId: data.roomId,
              message: "Successfully joined room",
              response_type: "success",
            });
          }
        } catch (error) {
          console.error("Error joining room:", error);
          socket.emit("room-join-error", {
            roomId: data.roomId,
            message: "Failed to join room",
            response_type: "error",
          });
        }
      });

      // Handle leaving specific rooms
      socket.on("leave-room", (data: { roomId: string }) => {
        try {
          if (data.roomId) {
            socket.leave(data.roomId);
            console.log(`User ${userId} left room: ${data.roomId}`);

            socket.emit("room-left", {
              roomId: data.roomId,
              message: "Successfully left room",
              response_type: "success",
            });
          }
        } catch (error) {
          console.error("Error leaving room:", error);
          socket.emit("room-leave-error", {
            roomId: data.roomId,
            message: "Failed to leave room",
            response_type: "error",
          });
        }
      });

      // Handle disconnection
      socket.on("disconnect", async () => {
        try {
          console.log(`User ${userId} disconnected`);
        } catch (error) {
          console.error("Error handling disconnect:", error);
        }
      });
    } catch (error) {
      console.error("Socket connection error:", error);
      socket.disconnect();
    }
  });

  console.log("✅ Socket.IO initialized successfully");
};
