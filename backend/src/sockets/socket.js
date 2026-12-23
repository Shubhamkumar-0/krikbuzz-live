import { Server } from "socket.io";
import Ball from "../models/Ball.js";

export function broadcastBall(io, matchId, event) {
  const room = io.sockets.adapter.rooms.get(`match:${matchId}`);
  if (!room) return;
  for (const socketId of room) {
    const socket = io.sockets.sockets.get(socketId);
    if (!socket) continue;
    if (socket.data.recovering) socket.data.pendingBalls.push(event);
    else socket.emit("ball", event);
  }
}

export function createSocketServer(httpServer, corsOrigin) {
  const io = new Server(httpServer, {
    path: "/ws",
    cors: { origin: corsOrigin || "*", methods: ["GET", "POST"] }
  });

  io.on("connection", async socket => {
    const matchId = String(socket.handshake.query.matchId || "demo");
    const since = Number(socket.handshake.query.since || 0);
    if (!matchId || !Number.isSafeInteger(since) || since < 0) {
      socket.emit("recovery_error", { message: "Invalid match or sequence number" });
      socket.disconnect(true);
      return;
    }

    socket.join(`match:${matchId}`);
    socket.data.recovering = true;
    socket.data.pendingBalls = [];
    try {
      const cursor = Ball.find({ matchId, seq: { $gt: since } }).sort({ seq: 1 }).lean().cursor();
      let lastSentSeq = since;
      for await (const ball of cursor) {
        if (!socket.connected) break;
        socket.emit("ball", { type: "ball", seq: ball.seq, ball });
        lastSentSeq = ball.seq;
      }
      while (socket.connected && socket.data.pendingBalls.length) {
        const pending = socket.data.pendingBalls.splice(0).sort((left, right) => left.seq - right.seq);
        for (const event of pending) {
          if (event.seq <= lastSentSeq) continue;
          socket.emit("ball", event);
          lastSentSeq = event.seq;
        }
      }
      socket.data.recovering = false;
      delete socket.data.pendingBalls;
    } catch (error) {
      console.error("WebSocket recovery failed:", error.message);
      socket.emit("recovery_error", { message: "Missed-ball recovery failed" });
      socket.disconnect(true);
    }
  });
  return io;
}
