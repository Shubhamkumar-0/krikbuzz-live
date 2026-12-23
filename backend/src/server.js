import dotenv from "dotenv";
import express from "express";
import cors from "cors";
import http from "node:http";
import mongoose from "mongoose";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { connectDB } from "./config/db.js";
import routes from "./routes/index.js";
import { createSocketServer } from "./sockets/socket.js";
import { ensureDemoMatch, startDemoSimulator, generateBall } from "./simulator/demoSimulator.js";

dotenv.config({ path: resolve(dirname(fileURLToPath(import.meta.url)), "../../.env") });

export async function createApp({ startServices = true } = {}) {
  if (process.env.NODE_ENV === "production" && (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32)) {
    throw new Error("JWT_SECRET must contain at least 32 characters in production");
  }
  const app = express();
  app.use(cors({ origin: process.env.CORS_ORIGIN || "*" }));
  app.use(express.json({ limit: "100kb" }));
  const server = http.createServer(app);
  const io = createSocketServer(server, process.env.CORS_ORIGIN || "*");
  app.locals.io = io;
  app.use("/api", routes(async id => {
    if (id !== "demo") throw new Error("Only demo match simulation is available");
    await ensureDemoMatch();
    return generateBall("demo", io);
  }));
  if (startServices) app.locals.stopSimulator = await startDemoSimulator(io);
  return { app, server, io };
}

const isMain = process.argv[1]?.endsWith("server.js");
if (isMain) {
  const port = Number(process.env.PORT || 5000);
  const uri = process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/krikbuzz";
  connectDB(uri).then(async () => {
    const { server } = await createApp();
    server.listen(port, () => console.log(`Krikbuzz backend listening on ${port}`));
  }).catch(error => {
    console.error("Failed to start:", error.message);
    process.exit(1);
  });
}
