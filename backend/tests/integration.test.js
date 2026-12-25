import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import request from "supertest";
import { io as connectSocket } from "socket.io-client";
import { createApp } from "../src/server.js";
import Ball from "../src/models/Ball.js";
import ChatMessage from "../src/models/ChatMessage.js";
import Match from "../src/models/Match.js";
import Prediction from "../src/models/Prediction.js";
import User from "../src/models/User.js";
import { ensureDemoMatch, generateBall, startDemoSimulator } from "../src/simulator/demoSimulator.js";
import { bucketRuns, calculateScore, predictionPoints } from "../src/utils/scoring.js";

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function connectFan(url, since, matchId = "demo") {
  const client = connectSocket(url, {
    path: "/ws",
    query: { matchId, since: String(since) },
    transports: ["websocket"],
    reconnection: false,
    timeout: 5000
  });
  await new Promise((resolve, reject) => {
    client.once("connect", resolve);
    client.once("connect_error", reject);
  });
  return client;
}

function waitForBall(client, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out waiting for a ball event")), timeoutMs);
    client.once("ball", event => {
      clearTimeout(timer);
      resolve(event);
    });
  });
}

function waitForEvent(client, eventName, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${eventName}`)), timeoutMs);
    client.once(eventName, event => {
      clearTimeout(timer);
      resolve(event);
    });
  });
}

test("API, simulator, prediction, chat, and websocket integration", async t => {
  const previousSecret = process.env.JWT_SECRET;
  const previousAiKey = process.env.AI_API_KEY;
  const previousCricketKey = process.env.CRICKET_API_KEY;
  process.env.JWT_SECRET = "integration-test-secret";
  delete process.env.AI_API_KEY;
  delete process.env.CRICKET_API_KEY;
  const databaseName = `krikbuzz_test_${process.pid}_${Date.now()}`;
  const uri = process.env.MONGODB_TEST_URI || process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/krikbuzz";
  await mongoose.connect(uri, { dbName: databaseName, serverSelectionTimeoutMS: 5000 });
  const { app, server, io } = await createApp({ startServices: false });
  await Promise.all([User.init(), Match.init(), Ball.init(), Prediction.init(), ChatMessage.init()]);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const clients = [];

  try {
    await t.test("today feed reports missing provider configuration without substituting demo data", async () => {
      const response = await request(app).get("/api/matches/today").expect(200);
      assert.equal(response.body.configured, false);
      assert.equal(response.body.source, "CricketData.org");
      assert.deepEqual(response.body.matches, []);
    });

    await t.test("persists completed provider fixtures for the previous-results section", async () => {
      const previousKey = process.env.CRICKET_API_KEY;
      const previousFetch = globalThis.fetch;
      const matchId = "provider-result-feed-test";
      process.env.CRICKET_API_KEY = `integration-provider-${Date.now()}`;
      globalThis.fetch = async input => {
        const endpoint = new URL(input).pathname.split("/").pop();
        if (endpoint === "currentMatches") {
          return Response.json({
            status: "success",
            data: [{
              id: matchId,
              name: "Thailand vs Uzbekistan",
              teams: ["Thailand", "Uzbekistan"],
              status: "Thailand won by 77 runs",
              matchEnded: true,
              dateTimeGMT: new Date().toISOString(),
              score: [{ inning: "Thailand Inning 1", r: 138, w: 7, o: 20 }]
            }]
          });
        }
        return Response.json({ status: "success", data: [] });
      };

      try {
        const response = await request(app).get("/api/matches/today").expect(200);
        assert.equal(response.body.matches[0].id, matchId);
        const savedMatch = await Match.findOne({ matchId }).lean();
        assert.equal(savedMatch.status, "finished");
        assert.equal(savedMatch.providerDetails.score[0].runs, 138);
        const previous = await request(app).get("/api/matches/provider/previous").expect(200);
        assert.ok(previous.body.some(match => match.id === matchId));
      } finally {
        globalThis.fetch = previousFetch;
        if (previousKey === undefined) delete process.env.CRICKET_API_KEY;
        else process.env.CRICKET_API_KEY = previousKey;
      }
    });

    await t.test("keeps saved provider match centres available when live data is unavailable", async () => {
      const matchId = "archived-provider-match";
      await Match.create({
        matchId,
        name: "Thailand vs Uzbekistan",
        teams: ["Thailand", "Uzbekistan"],
        source: "provider",
        status: "finished",
        providerDetails: {
          status: "Thailand won by 77 runs",
          date: "2026-12-25",
          score: [{ inning: "Thailand Inning 1", runs: 138, wickets: 7, overs: 20 }],
          scorecard: [{ inning: "Thailand Inning 1", batting: [], bowling: [] }],
          scorecardAvailable: true
        }
      });

      const response = await request(app).get(`/api/matches/provider/${matchId}`).expect(200);
      assert.equal(response.body.id, matchId);
      assert.equal(response.body.isLive, false);
      assert.equal(response.body.dataFresh, false);
      assert.equal(response.body.score[0].runs, 138);
      assert.equal(response.body.scorecardAvailable, true);
      assert.match(response.body.dataMessage, /saved match details only/i);
      const previous = await request(app).get("/api/matches/provider/previous").expect(200);
      assert.ok(previous.body.some(match => match.id === matchId && match.score[0].runs === 138));
    });

    await t.test("health and authentication contract", async () => {
      assert.deepEqual((await request(app).get("/api/health")).body, { status: "ok" });
      const signup = await request(app).post("/api/auth/signup").send({
        name: "Fan One", email: "fan-one@example.test", password: "password123", role: "admin"
      }).expect(201);
      assert.equal(signup.body.user.role, "fan");
      assert.ok(signup.body.token);
      const login = await request(app).post("/api/auth/login").send({
        email: "FAN-ONE@example.test", password: "password123"
      }).expect(200);
      assert.equal(login.body.user.id, signup.body.user.id);
      await request(app).post("/api/auth/signup").send({
        name: "Fan One", email: "fan-one@example.test", password: "password123"
      }).expect(409);
      await request(app).post("/api/matches/demo/simulate").expect(401);
      await ensureDemoMatch();
      await request(app).post("/api/matches/demo/simulate")
        .set("Authorization", `Bearer ${signup.body.token}`).expect(403);

      const admin = await User.create({
        name: "Admin",
        email: "admin@example.test",
        password: await bcrypt.hash("admin-password", 4),
        role: "admin"
      });
      const adminToken = jwt.sign({ id: admin._id, role: admin.role }, process.env.JWT_SECRET);
      await request(app).post("/api/matches/demo/simulate")
        .set("Authorization", `Bearer ${adminToken}`).expect(200);
    });

    await t.test("persisted simulator balls have increasing sequences and correct scores", async () => {
      await Ball.deleteMany({ matchId: "demo" });
      await Prediction.deleteMany({ matchId: "demo" });
      await Match.deleteMany({ matchId: "demo" });
      const match = await ensureDemoMatch();
      assert.equal(match.name, "Demo Match: India vs Australia T20");
      const seededBalls = Array.from({ length: 5 }, (_, index) => ({
        matchId: "demo", innings: 1, seq: index + 1, over: 1, ball: index + 1,
        runs: 2, extras: 0, extraType: "none", wicket: false, legal: true
      }));
      await Ball.insertMany(seededBalls);
      await Match.updateOne({ matchId: "demo" }, {
        $set: {
          "innings.0.runs": 0,
          "innings.0.wickets": 0,
          "innings.0.legalBalls": 0,
          "innings.0.extras": 0
        }
      });
      const repairedMatch = await ensureDemoMatch();
      assert.equal(repairedMatch.innings[0].runs, 10);
      assert.equal(repairedMatch.innings[0].legalBalls, 5);
      const generated = await Promise.all(Array.from({ length: 4 }, () => generateBall("demo", io)));
      assert.deepEqual(generated.map(ball => ball.seq), [6, 7, 8, 9]);
      const stored = await Ball.find({ matchId: "demo" }).sort({ seq: 1 });
      assert.deepEqual(stored.map(ball => ball.seq), Array.from({ length: 9 }, (_, index) => index + 1));
      const persistedMatch = await Match.findOne({ matchId: "demo" });
      const expected = calculateScore(stored);
      assert.equal(persistedMatch.innings[0].runs, expected.runs);
      assert.equal(persistedMatch.innings[0].wickets, expected.wickets);
      assert.equal(persistedMatch.innings[0].legalBalls, expected.legalBalls);
      const recovered = await request(app).get("/api/matches/demo/balls?since=5").expect(200);
      assert.deepEqual(recovered.body.balls.map(ball => ball.seq), [6, 7, 8, 9]);
      await request(app).get("/api/matches/demo/balls?since=-1").expect(400);
    });

    await t.test("prediction locking, uniqueness, scoring, and leaderboard", async () => {
      await Ball.deleteMany({ matchId: "demo" });
      await Prediction.deleteMany({ matchId: "demo" });
      await Match.deleteMany({ matchId: "demo" });
      await ensureDemoMatch();

      const accounts = [];
      for (let index = 1; index <= 3; index += 1) {
        const response = await request(app).post("/api/auth/signup").send({
          name: `Predictor ${index}`,
          email: `predictor-${index}@example.test`,
          password: "password123"
        }).expect(201);
        accounts.push(response.body);
      }
      await Match.create({
        matchId: "real-provider-match",
        name: "Real Provider Match",
        teams: ["India", "Australia"],
        source: "provider"
      });
      await request(app).post("/api/matches/real-provider-match/predictions")
        .set("Authorization", `Bearer ${accounts[0].token}`)
        .send({ innings: 1, over: 1, bucket: "0-5" }).expect(423);

      const buckets = ["0-5", "6-10", "11+"];
      for (let index = 0; index < accounts.length; index += 1) {
        const payload = { innings: 1, over: 1, bucket: buckets[index] };
        await request(app).post("/api/matches/demo/predictions")
          .set("Authorization", `Bearer ${accounts[index].token}`).send(payload).expect(201);
        if (index === 0) {
          await request(app).post("/api/matches/demo/predictions")
            .set("Authorization", `Bearer ${accounts[index].token}`).send(payload).expect(409);
        }
      }

      await Ball.insertMany(Array.from({ length: 5 }, (_, index) => ({
        matchId: "demo", innings: 1, seq: index + 1, over: 1, ball: index + 1,
        runs: 2, extras: 0, extraType: "none", wicket: false, legal: true
      })));
      await Match.updateOne({ matchId: "demo" }, {
        $set: { "innings.0.runs": 10, "innings.0.legalBalls": 5 }
      });
      const fan = await connectFan(baseUrl, 5);
      clients.push(fan);
      const liveLeaderboard = waitForEvent(fan, "leaderboard");
      let legalCount = 5;
      for (let attempts = 0; legalCount < 6 && attempts < 20; attempts += 1) {
        const ball = await generateBall("demo", io);
        if (ball.legal) legalCount += 1;
      }
      const leaderboardUpdate = await liveLeaderboard;
      assert.equal(leaderboardUpdate.length, 3);
      fan.disconnect();
      clients.splice(clients.indexOf(fan), 1);
      assert.equal(legalCount, 6, "simulator should complete the over with legal deliveries");
      const overBalls = await Ball.find({ matchId: "demo", innings: 1, over: 1 });
      const actualBucket = bucketRuns(overBalls.reduce((sum, ball) => sum + ball.runs + ball.extras, 0));
      const predictions = await Prediction.find({ matchId: "demo", innings: 1, over: 1 });
      assert.equal(predictions.length, 3);
      assert.ok(predictions.every(prediction => prediction.scored));
      for (const prediction of predictions) {
        assert.equal(prediction.points, predictionPoints(prediction.bucket, actualBucket));
      }
      await request(app).post("/api/matches/demo/predictions")
        .set("Authorization", `Bearer ${accounts[0].token}`)
        .send({ innings: 1, over: 1, bucket: "0-5" }).expect(423);
      const leaderboard = await request(app).get("/api/matches/demo/leaderboard").expect(200);
      assert.equal(leaderboard.body.length, 3);
      assert.deepEqual(leaderboard.body.map(row => row.points), [...leaderboard.body.map(row => row.points)].sort((a, b) => b - a));
    });

    await t.test("Ask the Match answers only from stored data", async () => {
      const balls = await Ball.find({ matchId: "demo", innings: 1 });
      const score = calculateScore(balls);
      const answer = await request(app).post("/api/matches/demo/ask")
        .send({ question: "What is the current score?" }).expect(200);
      assert.equal(answer.body.answer, `The current score is ${score.runs}/${score.wickets} in ${score.overs} overs.`);
      const refusal = await request(app).post("/api/matches/demo/ask")
        .send({ question: "Who will win the match?" }).expect(200);
      assert.match(refusal.body.answer, /can't answer that from the stored match data/i);
      const futureQuestion = await request(app).post("/api/matches/demo/ask")
        .send({ question: "How many runs will India score?" }).expect(200);
      assert.match(futureQuestion.body.answer, /can't answer that from the stored match data/i);
    });

    await t.test("chat rate limiting and abusive-content rejection", async () => {
      const fan = await User.findOne({ email: "fan-one@example.test" });
      const token = jwt.sign({ id: fan._id, role: fan.role }, process.env.JWT_SECRET);
      for (let index = 0; index < 5; index += 1) {
        await request(app).post("/api/matches/demo/chat")
          .set("Authorization", `Bearer ${token}`).send({ text: `Message ${index + 1}` }).expect(201);
      }
      const history = await request(app).get("/api/matches/demo/chat").expect(200);
      assert.equal(history.body.length, 5);
      assert.equal(history.body[0].text, "Message 1");
      assert.equal(history.body[0].name, "Fan One");
      await request(app).post("/api/matches/demo/chat")
        .set("Authorization", `Bearer ${token}`).send({ text: "One more message" }).expect(429);
      const abusive = await request(app).post("/api/auth/signup").send({
        name: "Moderation test", email: "moderation@example.test", password: "password123"
      }).expect(201);
      await request(app).post("/api/matches/demo/chat")
        .set("Authorization", `Bearer ${abusive.body.token}`)
        .send({ text: "You are an idiot" }).expect(422);
      const realtimeUser = await request(app).post("/api/auth/signup").send({
        name: "Realtime fan", email: "realtime@example.test", password: "password123"
      }).expect(201);
      const lastBall = await Ball.findOne({ matchId: "demo" }).sort({ seq: -1 }).select("seq");
      const fanSocket = await connectFan(baseUrl, lastBall.seq);
      clients.push(fanSocket);
      const incomingChat = waitForEvent(fanSocket, "chat");
      const sentMessage = await request(app).post("/api/matches/demo/chat")
        .set("Authorization", `Bearer ${realtimeUser.body.token}`)
        .send({ text: "Realtime message" }).expect(201);
      assert.equal((await incomingChat).id, sentMessage.body.id);
      fanSocket.disconnect();
      clients.splice(clients.indexOf(fanSocket), 1);

      const providerFan = await connectFan(baseUrl, 0, "real-provider-match");
      clients.push(providerFan);
      const providerChat = waitForEvent(providerFan, "chat");
      const providerMessage = await request(app).post("/api/matches/real-provider-match/chat")
        .set("Authorization", `Bearer ${realtimeUser.body.token}`)
        .send({ text: "Real match room message" }).expect(201);
      assert.equal((await providerChat).id, providerMessage.body.id);
      const providerHistory = await request(app).get("/api/matches/real-provider-match/chat").expect(200);
      assert.equal(providerHistory.body[0].text, "Real match room message");
      providerFan.disconnect();
      clients.splice(clients.indexOf(providerFan), 1);
    });

    await t.test("broadcasts to 50 fans and replays every missed ball in order", async () => {
      const latest = await Ball.findOne({ matchId: "demo" }).sort({ seq: -1 }).select("seq");
      const since = latest?.seq || 0;
      const fans = await Promise.all(Array.from({ length: 50 }, () => connectFan(baseUrl, since)));
      clients.push(...fans);
      const deliveryCounts = Array(fans.length).fill(0);
      fans.forEach((client, index) => client.on("ball", () => { deliveryCounts[index] += 1; }));
      const received = Promise.all(fans.map(client => waitForBall(client)));
      const startedAt = Date.now();
      const broadcast = await generateBall("demo", io);
      const events = await received;
      assert.ok(events.every(event => event.seq === broadcast.seq));
      assert.ok(Date.now() - startedAt < 1000, "all connected fans should receive the delivery within one second");
      await wait(100);
      assert.ok(deliveryCounts.every(count => count === 1), "a live delivery should be emitted only once per client");

      for (const client of fans) client.disconnect();
      clients.length = 0;

      const base = (await Ball.findOne({ matchId: "demo" }).sort({ seq: -1 }).select("seq")).seq;
      const missed = [await generateBall("demo", io), await generateBall("demo", io), await generateBall("demo", io)];
      const recoveringClient = connectSocket(baseUrl, {
        path: "/ws", query: { matchId: "demo", since: String(base) },
        transports: ["websocket"], reconnection: false, timeout: 5000
      });
      clients.push(recoveringClient);
      const recoveredEvents = [];
      recoveringClient.on("ball", event => recoveredEvents.push(event));
      await new Promise((resolve, reject) => {
        recoveringClient.once("connect", resolve);
        recoveringClient.once("connect_error", reject);
      });
      const liveDuringRecovery = await generateBall("demo", io);
      for (let attempt = 0; recoveredEvents.length < missed.length + 1 && attempt < 50; attempt += 1) await wait(50);
      await wait(100);
      assert.deepEqual(
        recoveredEvents.map(event => event.seq),
        [...missed.map(ball => ball.seq), liveDuringRecovery.seq]
      );
    });

    await t.test("simulator continues on its three-second interval", async () => {
      const before = await Ball.countDocuments({ matchId: "demo" });
      const stop = await startDemoSimulator(io);
      try {
        await wait(3200);
      } finally {
        stop();
      }
      const after = await Ball.countDocuments({ matchId: "demo" });
      assert.ok(after > before, "the simulator should persist a ball after its interval");
    });
  } finally {
    clients.forEach(client => client.disconnect());
    await new Promise(resolve => io.close(resolve));
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
    if (previousAiKey === undefined) delete process.env.AI_API_KEY;
    else process.env.AI_API_KEY = previousAiKey;
    if (previousCricketKey === undefined) delete process.env.CRICKET_API_KEY;
    else process.env.CRICKET_API_KEY = previousCricketKey;
  }
});
