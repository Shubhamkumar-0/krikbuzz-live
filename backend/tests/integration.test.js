import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import request from "supertest";
import WebSocket from "ws";
import { createApp } from "../src/server.js";
import Ball from "../src/models/Ball.js";
import ChatMessage from "../src/models/ChatMessage.js";
import Match from "../src/models/Match.js";
import Prediction from "../src/models/Prediction.js";
import PredictionWindow from "../src/models/PredictionWindow.js";
import User from "../src/models/User.js";
import { ensureDemoMatch, generateBall, startDemoSimulator } from "../src/simulator/demoSimulator.js";
import { bucketRuns, predictionPoints } from "../src/utils/scoring.js";

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function connectRaw(baseUrl, matchId = "demo", since = 0) {
  const url = new URL("/ws", baseUrl);
  url.search = new URLSearchParams({ matchId, since: String(since) }).toString();
  const client = new WebSocket(url);
  await new Promise((resolve, reject) => {
    client.once("open", resolve);
    client.once("error", reject);
  });
  return client;
}

function waitForMessage(client, predicate, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      client.off("message", onMessage);
      reject(new Error("Timed out waiting for a WebSocket message"));
    }, timeoutMs);
    function onMessage(buffer) {
      const message = JSON.parse(buffer.toString());
      if (!predicate(message)) return;
      clearTimeout(timer);
      client.off("message", onMessage);
      resolve(message);
    }
    client.on("message", onMessage);
  });
}

async function resetDemo() {
  await Promise.all([
    Ball.deleteMany({ matchId: "demo" }),
    Prediction.deleteMany({ matchId: "demo" }),
    PredictionWindow.deleteMany({ matchId: "demo" }),
    Match.deleteOne({ matchId: "demo" })
  ]);
  return ensureDemoMatch();
}

test("demo API, simulator, predictions, chat, and raw WebSocket integration", async t => {
  const previousSecret = process.env.JWT_SECRET;
  const previousAiKey = process.env.AI_API_KEY;
  const previousPredictionWindow = process.env.PREDICTION_WINDOW_MS;
  process.env.JWT_SECRET = "integration-test-secret";
  process.env.PREDICTION_WINDOW_MS = "1";
  delete process.env.AI_API_KEY;
  const databaseName = `krikbuzz_test_${process.pid}_${Date.now()}`;
  const uri = process.env.MONGODB_TEST_URI || process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/krikbuzz";
  await mongoose.connect(uri, { dbName: databaseName, serverSelectionTimeoutMS: 5000 });
  await mongoose.connection.collection("predictions").createIndex(
    { userId: 1, matchId: 1, innings: 1, over: 1 },
    { unique: true, name: "legacy_prediction_window_unique" }
  );
  const { app, server, hub } = await createApp({ startServices: false });
  await Promise.all([
    User.init(), Match.init(), Ball.init(), Prediction.init(),
    PredictionWindow.init(), ChatMessage.init()
  ]);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const clients = new Set();

  try {
    await t.test("health, authentication and demo is the only core match feed", async () => {
      const predictionIndexes = await Prediction.collection.indexes();
      assert.equal(predictionIndexes.some(index => index.name === "legacy_prediction_window_unique"), false);
      assert.deepEqual((await request(app).get("/api/health")).body, { status: "ok" });
      await request(app).get("/api/matches/today").expect(404);
      const demo = await ensureDemoMatch();
      const listed = await request(app).get("/api/matches").expect(200);
      assert.deepEqual(listed.body.map(match => match.matchId), ["demo"]);
      assert.equal(demo.matchId, "demo");
      const signup = await request(app).post("/api/auth/signup").send({
        name: "Fan One", email: "fan-one@example.test", password: "password123", role: "admin"
      }).expect(201);
      assert.equal(signup.body.user.role, "fan");
      await request(app).post("/api/matches/demo/simulate").expect(401);
      const admin = await User.create({
        name: "Admin",
        email: "admin@example.test",
        password: await bcrypt.hash("admin-password", 4),
        role: "admin"
      });
      const adminToken = jwt.sign({ id: admin._id, role: admin.role }, process.env.JWT_SECRET);
      const beforeManualSimulation = await Ball.countDocuments({ matchId: "demo" });
      const openedAt = new Date();
      await PredictionWindow.updateOne(
        { matchId: "demo", cycle: 1, innings: 1, over: 1 },
        { $set: { status: "open", openedAt, closesAt: new Date(openedAt.getTime() + 300000) } },
        { upsert: true }
      );
      assert.equal((await PredictionWindow.findOne({
        matchId: "demo", cycle: 1, innings: 1, over: 1
      }).lean()).status, "open");
      await request(app).post("/api/matches/demo/simulate")
        .set("Authorization", `Bearer ${adminToken}`).expect(200);
      assert.equal(await Ball.countDocuments({ matchId: "demo" }), beforeManualSimulation);
    });

    await t.test("native WebSocket accepts the required URL and returns raw JSON", async () => {
      await resetDemo();
      const client = await connectRaw(baseUrl, "demo", 0);
      clients.add(client);
      const ballMessage = waitForMessage(client, message => message.type === "ball");
      const stored = await generateBall("demo", hub, () => 0.4);
      const received = await ballMessage;
      assert.equal(received.seq, stored.seq);
      assert.equal(received.ball.striker, "Rohit Sharma");
      assert.equal(received.ball.bowler, "Jasprit Bumrah");
      assert.equal(typeof received.type, "string");
      client.close();
      clients.delete(client);
    });

    await t.test("REST returns every delivery after since unless a limit is requested", async () => {
      const fixtureBalls = Array.from({ length: 1002 }, (_, index) => ({
        matchId: "balls-contract",
        cycle: 1,
        innings: 1,
        seq: index + 1,
        over: Math.floor(index / 6) + 1,
        ball: index % 6 + 1
      }));
      await Ball.insertMany(fixtureBalls);
      const complete = await request(app).get("/api/matches/balls-contract/balls?since=0").expect(200);
      assert.equal(complete.body.balls.length, 1002);
      assert.equal(complete.body.balls[0].seq, 1);
      assert.equal(complete.body.balls.at(-1).seq, 1002);
      const page = await request(app).get("/api/matches/balls-contract/balls?since=10&limit=5").expect(200);
      assert.deepEqual(page.body.balls.map(ball => ball.seq), [11, 12, 13, 14, 15]);
      await request(app).get("/api/matches/balls-contract/balls?limit=1001").expect(400);
      await request(app).get("/api/matches/balls-contract/balls?since=-1").expect(400);
      await Ball.deleteMany({ matchId: "balls-contract" });
    });

    await t.test("simulator records player stats, extras, wickets, strike rotation and global sequence", async () => {
      await resetDemo();
      const single = await generateBall("demo", hub, () => 0.4);
      const wide = await generateBall("demo", hub, () => 0.75);
      const wicket = await generateBall("demo", hub, () => 0.9);
      assert.equal(single.runs, 1);
      assert.equal(wide.legal, false);
      assert.equal(wide.extraType, "wide");
      assert.equal(wicket.wicket, true);
      assert.equal(wicket.wicketType, "bowled");
      assert.deepEqual([single.seq, wide.seq, wicket.seq], [1, 2, 3]);
      assert.deepEqual([single.ball, wide.ball, wicket.ball], [1, 1, 2], "extras must not increment legal ball number");
      assert.equal(wide.striker, "Shubman Gill", "odd completed runs rotate the strike");
      const detail = await request(app).get("/api/matches/demo").expect(200);
      assert.equal(detail.body.score.runs, single.runs + wide.extras);
      assert.equal(detail.body.score.legalBalls, 2);
      const lastBallAnswer = await request(app).post("/api/matches/demo/ask")
        .send({ question: "What happened on the last ball?" }).expect(200);
      assert.match(lastBallAnswer.body.answer, /over 1\.2/);
      assert.ok(detail.body.playerStats.batters.some(player => player.name === "Rohit Sharma"));
      assert.ok(detail.body.playerStats.bowlers.some(player => player.name === "Jasprit Bumrah"));
      const battingFigures = await request(app).post("/api/matches/demo/ask")
        .send({ question: "How many runs did Rohit Sharma score?" }).expect(200);
      assert.match(battingFigures.body.answer, /Rohit Sharma has scored 1 run/);
      const bowlingFigures = await request(app).post("/api/matches/demo/ask")
        .send({ question: "How many wickets did Jasprit Bumrah take?" }).expect(200);
      assert.match(bowlingFigures.body.answer, /1 bowler-credited wicket/);
      const top = await request(app).post("/api/matches/demo/ask").send({ question: "Who is the top scorer?" }).expect(200);
      assert.match(top.body.answer, /Rohit Sharma/);
    });

    await t.test("legacy runaway demo data starts a clean cycle without resetting global sequence", async () => {
      await Promise.all([
        Ball.deleteMany({ matchId: "demo" }),
        Prediction.deleteMany({ matchId: "demo" }),
        PredictionWindow.deleteMany({ matchId: "demo" }),
        Match.deleteOne({ matchId: "demo" })
      ]);
      await Match.create({
        matchId: "demo",
        name: "Legacy demo",
        teams: ["India", "Australia"],
        innings: [{ innings: 1, battingTeam: "India", bowlingTeam: "Australia", runs: 7034, wickets: 208, legalBalls: 4838, status: "live" }],
        currentInnings: 1
      });
      await Ball.insertMany(Array.from({ length: 11 }, (_, index) => ({
        matchId: "demo", innings: 1, seq: index + 1, over: 1, ball: index + 1,
        wicket: true, legal: true
      })));
      const migrated = await ensureDemoMatch();
      assert.equal(migrated.cycle, 2);
      assert.equal(migrated.currentInnings, 1);
      assert.equal(migrated.innings[0].runs, 0);
      const firstFreshBall = await generateBall("demo", hub, () => 0.1);
      assert.equal(firstFreshBall.seq, 12);
      assert.equal(firstFreshBall.cycle, 2);
    });

    await t.test("two innings chase a target, produce a result, and roll into a new cycle", async () => {
      await resetDemo();
      await Match.updateOne({ matchId: "demo" }, { $set: { oversLimit: 1 } });
      let last;
      for (let index = 0; index < 6; index += 1) last = await generateBall("demo", hub, () => 0.4);
      let match = await Match.findOne({ matchId: "demo" });
      assert.equal(match.currentInnings, 2);
      assert.equal(match.innings[0].runs, 6);
      assert.equal(match.innings[1].target, 7);
      const chased = await generateBall("demo", hub, () => 0.72);
      assert.equal(chased.runs, 6);
      const winningBall = await generateBall("demo", hub, () => 0.4);
      match = await Match.findOne({ matchId: "demo" });
      assert.equal(match.status, "finished");
      assert.match(match.result, /Australia won by 9 wickets/);
      assert.ok(winningBall.seq > last.seq);

      match.cycleCompletedAt = new Date(Date.now() - 10_000);
      await match.save();
      const nextCycleBall = await generateBall("demo", hub, () => 0.1);
      match = await Match.findOne({ matchId: "demo" });
      assert.equal(match.cycle, 2);
      assert.equal(match.currentInnings, 1);
      assert.equal(nextCycleBall.cycle, 2);
      assert.ok(nextCycleBall.seq > winningBall.seq);
      const currentMatch = await request(app).get("/api/matches/demo").expect(200);
      assert.ok(currentMatch.body.recentBalls.every(ball => ball.cycle === 2));
    });

    await t.test("prediction window pauses deliveries and exposes authoritative timestamps", async () => {
      await resetDemo();
      const fan = await request(app).post("/api/auth/signup").send({
        name: "Window Fan",
        email: "window@example.test",
        password: "password123"
      }).expect(201);
      const openedAt = new Date();
      await PredictionWindow.updateOne(
        { matchId: "demo", cycle: 1, innings: 1, over: 1 },
        { $set: { status: "open", pending: 0, openedAt, closesAt: new Date(openedAt.getTime() + 500) } }
      );
      const status = await request(app).get("/api/matches/demo/predictions/me")
        .set("Authorization", `Bearer ${fan.body.token}`)
        .expect(200);
      assert.equal(status.body.status, "open");
      assert.ok(status.body.openedAt);
      assert.ok(status.body.closesAt);
      assert.ok(status.body.serverTime);
      assert.equal(await generateBall("demo", hub, () => 0.4), null);
      await wait(520);
      assert.ok(await generateBall("demo", hub, () => 0.4));
      const locked = await PredictionWindow.findOne({
        matchId: "demo", cycle: 1, innings: 1, over: 1
      }).lean();
      assert.equal(locked.status, "locked");
    });

    await t.test("prediction windows synchronize over WebSocket and guard missing windows", async () => {
      await resetDemo();
      const fan = await request(app).post("/api/auth/signup").send({
        name: "Sync Fan",
        email: "sync-fan@example.test",
        password: "password123"
      }).expect(201);
      const headers = { Authorization: `Bearer ${fan.body.token}` };
      await PredictionWindow.deleteMany({ matchId: "demo" });

      const openedAt = new Date();
      await PredictionWindow.create({
        matchId: "demo",
        cycle: 1,
        innings: 1,
        over: 1,
        status: "open",
        pending: 0,
        openedAt,
        closesAt: new Date(openedAt.getTime() + 10_000)
      });

      const wsUrl = new URL("/ws?matchId=demo&since=0", baseUrl);
      const client = new WebSocket(wsUrl);
      clients.add(client);
      const initialWindowPromise = waitForMessage(client, message => message.type === "predictionWindow");
      await new Promise((resolve, reject) => {
        client.once("open", resolve);
        client.once("error", reject);
      });
      const initialWindow = await initialWindowPromise;
      assert.equal(initialWindow.status, "open");
      assert.equal(initialWindow.over, 1);
      assert.ok(initialWindow.closesAt);
      assert.ok(initialWindow.serverTime);

      const lockedEventPromise = waitForMessage(
        client,
        message => message.type === "predictionWindow" && message.over === 1 && message.status === "locked"
      );
      await PredictionWindow.updateOne(
        { matchId: "demo", cycle: 1, innings: 1, over: 1 },
        { $set: { closesAt: new Date(Date.now() - 1000) } }
      );
      const firstBall = await generateBall("demo", hub, () => 0.4);
      assert.ok(firstBall);
      const lockedEvent = await lockedEventPromise;
      assert.equal(lockedEvent.locked, true);

      const prevWindowMs = process.env.PREDICTION_WINDOW_MS;
      process.env.PREDICTION_WINDOW_MS = "5000";
      try {
        const nextOpenPromise = waitForMessage(
          client,
          message => message.type === "predictionWindow" && message.over === 2 && message.status === "open"
        );
        for (let index = 1; index < 6; index += 1) await generateBall("demo", hub, () => 0.4);
        const nextOpen = await nextOpenPromise;
        assert.equal(nextOpen.locked, false);
        assert.ok(nextOpen.openedAt);
        assert.ok(nextOpen.closesAt);
        client.close();
        clients.delete(client);

        await PredictionWindow.deleteMany({ matchId: "demo", cycle: 1, innings: 1, over: 1 });
        await Match.updateOne(
          { matchId: "demo" },
          { $set: { "innings.0.legalBalls": 0 } }
        );
        await request(app).post("/api/matches/demo/predictions")
          .set(headers)
          .send({ cycle: 1, innings: 1, over: 1, bucket: "0-5" })
          .expect(423);

        await resetDemo();
        await PredictionWindow.deleteMany({ matchId: "demo" });
        const concurrent = await Promise.all([
          request(app).post("/api/matches/demo/predictions").set(headers)
            .send({ cycle: 1, innings: 1, over: 1, bucket: "0-5" }),
          request(app).post("/api/matches/demo/predictions").set(headers)
            .send({ cycle: 1, innings: 1, over: 1, bucket: "6-10" })
        ]);
        assert.deepEqual(concurrent.map(response => response.status).sort(), [201, 409]);
      } finally {
        process.env.PREDICTION_WINDOW_MS = prevWindowMs;
      }
    });

    await t.test("simulator scheduler pauses during open prediction window and resumes on expiry", async () => {
      await resetDemo();
      const openedAt = new Date();
      await PredictionWindow.updateOne(
        { matchId: "demo", cycle: 1, innings: 1, over: 1 },
        { $set: { status: "open", pending: 0, openedAt, closesAt: new Date(openedAt.getTime() + 450) } }
      );
      const stop = await startDemoSimulator(hub);
      try {
        await wait(200);
        assert.equal(await Ball.countDocuments({ matchId: "demo" }), 0);
        await wait(500);
        assert.ok(await Ball.countDocuments({ matchId: "demo" }) >= 1);
      } finally {
        stop();
      }
      const afterStop = await Ball.countDocuments({ matchId: "demo" });
      await wait(250);
      assert.equal(await Ball.countDocuments({ matchId: "demo" }), afterStop);
    });

    await t.test("prediction submissions reserve an open window, lock on first ball and score once", async () => {
      await resetDemo();
      const fan = await request(app).post("/api/auth/signup").send({
        name: "Predictor", email: "predictor@example.test", password: "password123"
      }).expect(201);
      const headers = { Authorization: `Bearer ${fan.body.token}` };
      const payload = { cycle: 1, innings: 1, over: 1, bucket: "0-5" };
      const openedAt = new Date();
      await PredictionWindow.updateOne(
        { matchId: "demo", cycle: 1, innings: 1, over: 1 },
        { $set: { status: "open", pending: 0, openedAt, closesAt: new Date(openedAt.getTime() + 5000) } }
      );
      const submissions = await Promise.all([
        request(app).post("/api/matches/demo/predictions").set(headers).send(payload),
        request(app).post("/api/matches/demo/predictions").set(headers).send(payload)
      ]);
      assert.deepEqual(submissions.map(response => response.status).sort(), [201, 409]);
      await PredictionWindow.updateOne(
        { matchId: "demo", cycle: 1, innings: 1, over: 1 },
        { $set: { closesAt: new Date(Date.now() - 1000) } }
      );
      await generateBall("demo", hub, () => 0.4);
      await request(app).post("/api/matches/demo/predictions")
        .set(headers).send(payload).expect(423);
      for (let index = 1; index < 6; index += 1) await generateBall("demo", hub, () => 0.4);
      const prediction = await Prediction.findOne({ matchId: "demo", cycle: 1, innings: 1, over: 1 });
      const actual = bucketRuns(6);
      assert.equal(prediction.scored, true);
      assert.equal(prediction.points, predictionPoints("0-5", actual));
      const status = await request(app).get("/api/matches/demo/predictions/me").set(headers).expect(200);
      assert.equal(status.body.cycle, 1);
      assert.equal(status.body.totalPoints, predictionPoints("0-5", actual));
      assert.equal(status.body.history.length, 1);
      assert.deepEqual(status.body.history[0], {
        cycle: 1,
        innings: 1,
        over: 1,
        bucket: "0-5",
        scored: true,
        points: predictionPoints("0-5", actual),
        actualRuns: 6,
        actualBucket: actual,
        outcome: predictionPoints("0-5", actual) === 10
          ? "exact"
          : predictionPoints("0-5", actual) === 3
            ? "close"
            : "miss"
      });
      const nextCyclePrediction = await Prediction.create({
        userId: fan.body.user.id,
        matchId: "demo",
        cycle: 2,
        innings: 1,
        over: 1,
        bucket: "0-5"
      });
      assert.equal(nextCyclePrediction.cycle, 2);
    });

    await t.test("chat history persists and raw WebSocket chat is broadcast", async () => {
      await resetDemo();
      const fan = await request(app).post("/api/auth/signup").send({
        name: "Chat Fan", email: "chatfan@example.test", password: "password123"
      }).expect(201);
      const client = await connectRaw(baseUrl, "demo", 0);
      clients.add(client);
      const chatReceived = waitForMessage(client, message => message.type === "chat");
      const posted = await request(app).post("/api/matches/demo/chat")
        .set("Authorization", `Bearer ${fan.body.token}`)
        .send({ text: "Good over!" }).expect(201);
      assert.equal((await chatReceived).id.toString(), posted.body.id);
      const history = await request(app).get("/api/matches/demo/chat").expect(200);
      assert.equal(history.body[0].text, "Good over!");
      client.close();
      clients.delete(client);
    });

    await t.test("50 native WebSocket clients receive one live ball and ordered reconnect recovery", async () => {
      await resetDemo();
      const fans = await Promise.all(Array.from({ length: 50 }, () => connectRaw(baseUrl, "demo", 0)));
      fans.forEach(client => clients.add(client));
      const received = fans.map(client => waitForMessage(client, message => message.type === "ball"));
      const started = Date.now();
      const broadcast = await generateBall("demo", hub, () => 0.4);
      const events = await Promise.all(received);
      assert.ok(events.every(event => event.seq === broadcast.seq));
      assert.ok(Date.now() - started < 1000);
      fans.forEach(client => {
        client.close();
        clients.delete(client);
      });

      const base = (await Ball.findOne({ matchId: "demo" }).sort({ seq: -1 }).select("seq").lean()).seq;
      const missed = [
        await generateBall("demo", hub, () => 0.4),
        await generateBall("demo", hub, () => 0.4),
        await generateBall("demo", hub, () => 0.4)
      ];
      const recovering = new WebSocket(new URL(`/ws?matchId=demo&since=${base}`, baseUrl));
      clients.add(recovering);
      const recoveredEvents = [];
      recovering.on("message", buffer => {
        const event = JSON.parse(buffer.toString());
        if (event.type === "ball") recoveredEvents.push(event);
      });
      await new Promise((resolve, reject) => {
        recovering.once("open", resolve);
        recovering.once("error", reject);
      });
      const live = await generateBall("demo", hub, () => 0.4);
      for (let attempt = 0; recoveredEvents.length < 4 && attempt < 50; attempt += 1) await wait(20);
      assert.deepEqual(recoveredEvents.map(event => event.seq), [...missed.map(ball => ball.seq), live.seq]);
      recovering.close();
      clients.delete(recovering);
    });

    await t.test("automatic simulator keeps producing persisted deliveries", async () => {
      await resetDemo();
      const before = await Ball.countDocuments({ matchId: "demo" });
      const stop = await startDemoSimulator(hub);
      try {
        await wait(3200);
      } finally {
        stop();
      }
      assert.ok(await Ball.countDocuments({ matchId: "demo" }) > before);
    });
  } finally {
    for (const client of clients) client.terminate();
    await new Promise(resolve => hub.close(resolve));
    await new Promise(resolve => server.close(resolve));
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
    if (previousAiKey === undefined) delete process.env.AI_API_KEY;
    else process.env.AI_API_KEY = previousAiKey;
    if (previousPredictionWindow === undefined) delete process.env.PREDICTION_WINDOW_MS;
    else process.env.PREDICTION_WINDOW_MS = previousPredictionWindow;
  }
});
