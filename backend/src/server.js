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
import Prediction from "./models/Prediction.js";

dotenv.config({ path: resolve(dirname(fileURLToPath(import.meta.url)), "../../.env") });

async function migratePredictionIndex() {
  await Prediction.createIndexes();
  const indexes = await Prediction.collection.indexes();
  const legacy = indexes.find(index =>
    index.unique &&
    index.key.userId === 1 &&
    index.key.matchId === 1 &&
    index.key.innings === 1 &&
    index.key.over === 1 &&
    index.key.cycle === undefined
  );
  if (legacy) await Prediction.collection.dropIndex(legacy.name);
}

export async function createApp({ startServices = true } = {}) {
  if (process.env.NODE_ENV === "production" && (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32)) {
    throw new Error("JWT_SECRET must contain at least 32 characters in production");
  }
  const app = express();
  if (mongoose.connection.readyState === 1) await migratePredictionIndex();
  app.use(cors({ origin: process.env.CORS_ORIGIN || "*" }));
  app.use(express.json({ limit: "100kb" }));
  const server = http.createServer(app);
  const hub = createSocketServer(server, process.env.CORS_ORIGIN || "*");
  app.locals.liveHub = hub;
  app.use("/api", routes(async id => {
    if (id !== "demo") throw new Error("Only demo match simulation is available");
    await ensureDemoMatch();
    return generateBall("demo", hub);
  }));
  if (startServices) app.locals.stopSimulator = await startDemoSimulator(hub);
  if (process.env.NODE_ENV === "production") {
    const frontendDist = resolve(dirname(fileURLToPath(import.meta.url)), "../../frontend/dist");
    app.use(express.static(frontendDist));
    app.get("*", (req, res) => res.sendFile(resolve(frontendDist, "index.html")));
  }
  return { app, server, hub };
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
