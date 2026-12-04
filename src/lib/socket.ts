import { Server as HttpServer } from "http";
import { Server as SocketIOServer, Socket } from "socket.io";
import { TokenPayload, verifyToken } from "../utils/jwt";
import { getAllowedOrigins } from "./cors";

let io: SocketIOServer | null = null;

export interface AuthenticatedSocket extends Socket {
  data: {
    user?: TokenPayload;
  };
}

function extractToken(socket: Socket): string | null {
  const authToken = socket.handshake.auth?.token;
  if (typeof authToken === "string" && authToken.trim().length > 0) {
    return authToken.startsWith("Bearer ") ? authToken.slice(7).trim() : authToken.trim();
  }

  const authHeader = socket.handshake.headers?.authorization;
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    return authHeader.slice(7).trim();
  }

  return null;
}

export function initSocket(httpServer: HttpServer): SocketIOServer {
  io = new SocketIOServer(httpServer, {
    cors: {
      origin: getAllowedOrigins(),
      credentials: true,
    },
  });

  // Authenticate every handshake via JWT; reject unauthenticated connections.
  io.use((socket: AuthenticatedSocket, next) => {
    const token = extractToken(socket);
    if (!token) {
      return next(new Error("Authentication token required."));
    }

    try {
      const payload = verifyToken(token);
      socket.data.user = payload;
      return next();
    } catch {
      return next(new Error("Invalid or expired authentication token."));
    }
  });

  io.on("connection", (socket: AuthenticatedSocket) => {
    const user = socket.data.user;
    if (!user) {
      socket.disconnect(true);
      return;
    }

    // Authorize rooms server-side only; ignore client-supplied room joins.
    socket.join(`user:${user.userId}`);

    const roleUpper = user.role.toUpperCase();
    if (roleUpper === "DISPATCHER") {
      socket.join("role:dispatcher");
    } else if (roleUpper === "ADMIN") {
      socket.join("role:admin");
    }

    socket.on("disconnect", () => {
      // Connection closed cleanly
    });
  });

  return io;
}

export function getIO(): SocketIOServer {
  if (!io) {
    throw new Error("Socket.io was not initialized yet. Call initSocket() first in server.ts.");
  }
  return io;
}

/**
 * Safely emits an event to a specific user's authorized room.
 * Should only be called AFTER a Prisma transaction has committed.
 */
export function emitToUser(userId: string, event: string, payload: unknown): void {
  if (!io) return;
  io.to(`user:${userId}`).emit(event, payload);
}

/**
 * Safely emits an event to a specific role room ("dispatcher" | "admin").
 * Should only be called AFTER a Prisma transaction has committed.
 */
export function emitToRole(
  role: "dispatcher" | "admin",
  event: string,
  payload: unknown
): void {
  if (!io) return;
  io.to(`role:${role}`).emit(event, payload);
}
