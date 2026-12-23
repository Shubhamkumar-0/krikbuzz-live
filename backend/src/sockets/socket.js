import { Server } from "socket.io";
import Ball from "../models/Ball.js";

export function createSocketServer(httpServer, corsOrigin) {
  const io = new Server(httpServer, {
    path: "/ws",
    cors: { origin: corsOrigin || "*", methods: ["GET", "POST"] }
  });

  io.on("connection", async socket => {
    const matchId = socket.handshake.query.matchId || "demo";
    const since = Number(socket.handshake.query.since || 0);
    socket.join(`match:${matchId}`);
    const missed = await Ball.find({ matchId, seq: { $gt: since } }).sort({ seq: 1 }).limit(1000);
    missed.forEach(ball => socket.emit("ball", { type: "ball", seq: ball.seq, ball }));
  });
  return io;
}
