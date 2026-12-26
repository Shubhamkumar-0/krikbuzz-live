import { WebSocketServer, WebSocket } from "ws";
import Ball from "../models/Ball.js";
import Match from "../models/Match.js";
import PredictionWindow from "../models/PredictionWindow.js";
import { formatPredictionWindow } from "../utils/predictionWindow.js";

function send(socket, message) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

export function broadcastBall(hub, matchId, event) {
  if (!hub) return;
  for (const client of hub.clients) {
    if (client.matchId !== matchId || client.readyState !== WebSocket.OPEN) continue;
    if (client.recovering) client.pendingEvents.push(event);
    else send(client, event);
  }
}

export function createSocketServer(httpServer, corsOrigin) {
  const server = new WebSocketServer({ noServer: true });
  const allowedOrigins = corsOrigin === "*" ? null : new Set(String(corsOrigin || "").split(",").map(value => value.trim()));

  httpServer.on("upgrade", (request, socket, head) => {
    let url;
    try {
      url = new URL(request.url, "http://localhost");
    } catch {
      socket.destroy();
      return;
    }
    if (url.pathname !== "/ws") {
      socket.destroy();
      return;
    }
    const origin = request.headers.origin;
    if (origin && allowedOrigins && !allowedOrigins.has(origin)) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    server.handleUpgrade(request, socket, head, client => server.emit("connection", client, request, url));
  });

  server.on("connection", async (socket, request, url) => {
    const matchId = url.searchParams.get("matchId");
    const sinceText = url.searchParams.get("since") ?? "0";
    const since = Number(sinceText);
    if (!matchId || !Number.isSafeInteger(since) || since < 0) {
      send(socket, { type: "error", message: "matchId and a non-negative since sequence are required" });
      socket.close(1008, "Invalid match or sequence");
      return;
    }

    socket.matchId = matchId;
    socket.recovering = true;
    socket.pendingEvents = [];
    try {
      const cursor = Ball.find({ matchId, seq: { $gt: since } }).sort({ seq: 1 }).lean().cursor();
      let lastSentSeq = since;
      for await (const ball of cursor) {
        if (socket.readyState !== WebSocket.OPEN) break;
        send(socket, { type: "ball", seq: ball.seq, ball });
        lastSentSeq = ball.seq;
      }
      let sawPredictionWindow = false;
      const flushPending = () => {
        while (socket.readyState === WebSocket.OPEN && socket.pendingEvents.length) {
          const pending = socket.pendingEvents.splice(0);
          for (const event of pending) {
            if (event.type === "ball" && event.seq <= lastSentSeq) continue;
            send(socket, event);
            if (event.type === "ball") lastSentSeq = event.seq;
            if (event.type === "predictionWindow") sawPredictionWindow = true;
          }
        }
      };
      flushPending();
      if (socket.readyState === WebSocket.OPEN && !sawPredictionWindow) {
        const match = await Match.findOne({ matchId })
          .select("cycle currentInnings innings status")
          .lean();
        if (match?.status === "live") {
          const current = match.innings.find(item => item.innings === match.currentInnings);
          if (current) {
            const over = Math.floor(current.legalBalls / 6) + 1;
            const windowDoc = await PredictionWindow.findOne({
              matchId,
              cycle: match.cycle,
              innings: match.currentInnings,
              over
            }).lean();
            if (windowDoc && socket.readyState === WebSocket.OPEN && !sawPredictionWindow) {
              send(socket, {
                type: "predictionWindow",
                ...formatPredictionWindow(windowDoc)
              });
            }
          }
        }
      }
      flushPending();
      socket.recovering = false;
      delete socket.pendingEvents;
    } catch (error) {
      console.error("WebSocket recovery failed:", error.message);
      send(socket, { type: "error", message: "Missed-ball recovery failed" });
      socket.close(1011, "Recovery failed");
    }
  });

  const hub = {
    clients: server.clients,
    broadcast(matchId, event) {
      broadcastBall(hub, matchId, event);
    },
    close(callback) {
      for (const client of server.clients) client.terminate();
      server.close(callback);
    }
  };
  return hub;
}
