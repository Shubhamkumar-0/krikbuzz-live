import Match from "../models/Match.js";
import Ball from "../models/Ball.js";
import Prediction from "../models/Prediction.js";
import PredictionWindow from "../models/PredictionWindow.js";
import User from "../models/User.js";
import { generateBallCommentary } from "../services/ai.js";
import { bucketRuns, calculateScore, predictionPoints } from "../utils/scoring.js";
import { broadcastBall } from "../sockets/socket.js";

const MATCH_ID = "demo";
const CYCLE_INTERVAL_MS = 8_000;
const DEFAULT_PREDICTION_WINDOW_MS = 15_000;
const BATTERS = [
  "Rohit Sharma", "Shubman Gill", "Virat Kohli", "Suryakumar Yadav",
  "Hardik Pandya", "Ravindra Jadeja", "Rishabh Pant", "Axar Patel",
  "Kuldeep Yadav", "Jasprit Bumrah", "Arshdeep Singh"
];
const BOWLERS = [
  "Jasprit Bumrah", "Mohammed Siraj", "Kuldeep Yadav",
  "Ravindra Jadeja", "Hardik Pandya", "Arshdeep Singh"
];

let running = false;
let simulatorTimer;
const generationQueues = new Map();

function makeInnings(number, battingTeam, bowlingTeam, target = null) {
  return {
    innings: number,
    battingTeam,
    bowlingTeam,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    extras: 0,
    target,
    status: "live"
  };
}

function predictionWindowMs() {
  const configured = Number(process.env.PREDICTION_WINDOW_MS);
  return Number.isFinite(configured) && configured > 0
    ? configured
    : DEFAULT_PREDICTION_WINDOW_MS;
}

async function ensurePredictionWindow(matchId, cycle, innings, over) {
  const existing = await PredictionWindow.findOne({
    matchId, cycle, innings, over
  });
  if (existing) {
    if (existing.status === "open" && (!existing.openedAt || !existing.closesAt)) {
      const openedAt = new Date();
      existing.openedAt = openedAt;
      existing.closesAt = new Date(openedAt.getTime() + predictionWindowMs());
      await existing.save();
    }
    return existing;
  }
  const openedAt = new Date();
  return PredictionWindow.create({
    matchId,
    cycle,
    innings,
    over,
    status: "open",
    pending: 0,
    openedAt,
    closesAt: new Date(openedAt.getTime() + predictionWindowMs())
  });
}

async function openPredictionWindow(matchId, cycle, innings, over) {
  const openedAt = new Date();
  await PredictionWindow.findOneAndUpdate(
    { matchId, cycle, innings, over },
    {
      $set: {
        status: "open",
        pending: 0,
        openedAt,
        closesAt: new Date(openedAt.getTime() + predictionWindowMs())
      }
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
}

async function refreshCurrentInnings(match) {
  const current = match.innings.find(innings => innings.innings === match.currentInnings);
  if (!current) return;
  const cycleFilter = match.cycle === 1
    ? { $or: [{ cycle: 1 }, { cycle: { $exists: false } }] }
    : { cycle: match.cycle };
  const balls = await Ball.find({ matchId: match.matchId, ...cycleFilter, innings: match.currentInnings });
  const score = calculateScore(balls);
  current.runs = score.runs;
  current.wickets = score.wickets;
  current.legalBalls = score.legalBalls;
  current.extras = score.extras;
}

export async function ensureDemoMatch() {
  let match = await Match.findOne({ matchId: MATCH_ID });
  if (!match) {
    match = await Match.create({
      matchId: MATCH_ID,
      name: "India vs Australia T20",
      teams: ["India", "Australia"],
      cycle: 1,
      oversLimit: 20,
      innings: [makeInnings(1, "India", "Australia")],
      status: "live",
      currentInnings: 1
    });
  } else {
    match.teams = ["India", "Australia"];
    match.name = "India vs Australia T20";
    match.cycle ||= 1;
    match.oversLimit ||= 20;
    if (!match.innings.length) match.innings = [makeInnings(1, match.teams[0], match.teams[1])];
    if (match.innings.length === 1 && match.innings[0].status === "live" && match.currentInnings === 1) {
      const cycleFilter = match.cycle === 1
        ? { $or: [{ cycle: 1 }, { cycle: { $exists: false } }] }
        : { cycle: match.cycle };
      const legacyBalls = await Ball.find({ matchId: MATCH_ID, ...cycleFilter, innings: 1 });
      const legacyScore = calculateScore(legacyBalls);
      if (legacyScore.wickets > 10 || legacyScore.legalBalls > match.oversLimit * 6 || legacyScore.runs > 500) {
        match.cycle += 1;
        match.innings = [makeInnings(1, match.teams[0], match.teams[1])];
        match.currentInnings = 1;
        match.status = "live";
        match.result = "";
        match.cycleCompletedAt = null;
      } else {
        Object.assign(match.innings[0], legacyScore);
        match.innings[0].status = "finished";
        match.innings.push(makeInnings(2, match.teams[1], match.teams[0], legacyScore.runs + 1));
        match.currentInnings = 2;
        match.status = "live";
      }
    }
    await refreshCurrentInnings(match);
    await match.save();
  }
  const current = match.innings.find(innings => innings.innings === match.currentInnings);
  if (match.status === "live" && current) {
    await ensurePredictionWindow(
      MATCH_ID,
      match.cycle,
      match.currentInnings,
      Math.floor(current.legalBalls / 6) + 1
    );
  }
  return match;
}

export async function startDemoSimulator(hub) {
  if (running) return () => {};
  await ensureDemoMatch();
  running = true;
  simulatorTimer = setInterval(() => {
    generateBall(MATCH_ID, hub).catch(error => console.error("Simulator error:", error.message));
  }, 3000);
  return () => {
    clearInterval(simulatorTimer);
    simulatorTimer = undefined;
    running = false;
  };
}

export async function generateBall(matchId, hub, random = Math.random) {
  if (matchId !== MATCH_ID) throw new Error("Simulator only supports the demo match");
  const previous = generationQueues.get(matchId) || Promise.resolve();
  const current = previous.catch(() => {}).then(() => createBall(matchId, hub, random));
  generationQueues.set(matchId, current);
  try {
    return await current;
  } finally {
    if (generationQueues.get(matchId) === current) generationQueues.delete(matchId);
  }
}

async function beginNextCycle(match, hub) {
  match.cycle += 1;
  match.currentInnings = 1;
  match.innings = [makeInnings(1, match.teams[0], match.teams[1])];
  match.status = "live";
  match.result = "";
  match.cycleCompletedAt = null;
  await match.save();
  await openPredictionWindow(match.matchId, match.cycle, 1, 1);
  hub?.broadcast(match.matchId, { type: "match", match: match.toObject() });
}

async function closePredictionWindow(matchId, cycle, innings, over) {
  const query = { matchId, cycle, innings, over };
  await ensurePredictionWindow(matchId, cycle, innings, over);
  await PredictionWindow.updateOne({ ...query, status: "open" }, { $set: { status: "locked" } });
  let window = await PredictionWindow.findOne(query).lean();
  while (window?.pending > 0) {
    await new Promise(resolve => setTimeout(resolve, 5));
    window = await PredictionWindow.findOne(query).lean();
  }
}

async function preparePredictionWindow(matchId, cycle, innings, over) {
  let window = await ensurePredictionWindow(matchId, cycle, innings, over);
  const now = Date.now();
  if (window.status === "open") {
    const closesAt = window.closesAt ? new Date(window.closesAt).getTime() : now;
    if (closesAt > now) return false;
  }
  await closePredictionWindow(matchId, cycle, innings, over);
  return true;
}

function randomDelivery(random) {
  const roll = random();
  if (roll < 0.32) return { runs: 0, extras: 0, extraType: "none", wicket: false, wicketType: "", legal: true };
  if (roll < 0.48) return { runs: 1, extras: 0, extraType: "none", wicket: false, wicketType: "", legal: true };
  if (roll < 0.58) return { runs: 2, extras: 0, extraType: "none", wicket: false, wicketType: "", legal: true };
  if (roll < 0.70) return { runs: 4, extras: 0, extraType: "none", wicket: false, wicketType: "", legal: true };
  if (roll < 0.74) return { runs: 6, extras: 0, extraType: "none", wicket: false, wicketType: "", legal: true };
  if (roll < 0.79) return { runs: 0, extras: 1, extraType: "wide", wicket: false, wicketType: "", legal: false };
  if (roll < 0.83) return { runs: 0, extras: 1, extraType: "no-ball", wicket: false, wicketType: "", legal: false };
  if (roll < 0.86) return { runs: 0, extras: 1, extraType: "bye", wicket: false, wicketType: "", legal: true };
  if (roll < 0.89) return { runs: 0, extras: 1, extraType: "leg-bye", wicket: false, wicketType: "", legal: true };
  return {
    runs: 0, extras: 0, extraType: "none", wicket: true,
    wicketType: random() < 0.2 ? "run out" : random() < 0.5 ? "caught" : "bowled",
    legal: true
  };
}

async function transitionInnings(match, hub) {
  const completed = match.innings.find(innings => innings.innings === match.currentInnings);
  completed.status = "finished";
  if (match.currentInnings === 1) {
    const target = completed.runs + 1;
    match.currentInnings = 2;
    match.innings.push(makeInnings(2, match.teams[1], match.teams[0], target));
    match.status = "innings-break";
    match.result = `Target ${target}`;
    await match.save();
    await openPredictionWindow(match.matchId, match.cycle, 2, 1);
    match.status = "live";
    await match.save();
  } else {
    const first = match.innings.find(innings => innings.innings === 1);
    const second = match.innings.find(innings => innings.innings === 2);
    match.status = "finished";
    match.cycleCompletedAt = new Date();
    if (second.runs >= second.target) {
      match.result = `${second.battingTeam} won by ${9 - second.wickets} wickets`;
    } else if (first.runs === second.runs) {
      match.result = "Match tied";
    } else {
      match.result = `${first.battingTeam} won by ${first.runs - second.runs} runs`;
    }
  }
  await match.save();
  hub?.broadcast(match.matchId, { type: "match", match: match.toObject() });
}

async function createBall(matchId, hub, random) {
  let match = await Match.findOne({ matchId });
  if (!match) match = await ensureDemoMatch();
  if (match.status === "finished") {
    if (Date.now() - new Date(match.cycleCompletedAt || 0).getTime() < CYCLE_INTERVAL_MS) return null;
    await beginNextCycle(match, hub);
    match = await Match.findOne({ matchId });
  }

  const innings = match.innings.find(item => item.innings === match.currentInnings);
  if (!innings || match.currentInnings > 2 || match.status !== "live") {
    if (!innings) throw new Error("Demo match has an invalid innings state");
    return null;
  }
  const cycle = match.cycle;
  const inningsNumber = match.currentInnings;
  const previousLegal = await Ball.countDocuments({ matchId, cycle, innings: inningsNumber, legal: true });
  const over = Math.floor(previousLegal / 6) + 1;
  const canGenerate = await preparePredictionWindow(matchId, cycle, inningsNumber, over);
  if (!canGenerate) return null;

  const lastBall = await Ball.findOne({ matchId, cycle, innings: inningsNumber }).sort({ seq: -1 }).lean();
  const wicketsBefore = await Ball.countDocuments({ matchId, cycle, innings: inningsNumber, wicket: true });
  let striker = lastBall?.striker || BATTERS[0];
  let nonStriker = lastBall?.nonStriker || BATTERS[1];
  if (lastBall?.wicket) {
    striker = BATTERS[Math.min(wicketsBefore + 1, BATTERS.length - 1)];
  }
  if (lastBall && !lastBall.wicket && lastBall.strikeRotation) [striker, nonStriker] = [nonStriker, striker];
  if (lastBall && lastBall.over < over) [striker, nonStriker] = [nonStriker, striker];
  const deliveriesInOver = lastBall?.over === over
    ? await Ball.countDocuments({ matchId, cycle, innings: inningsNumber, over })
    : 0;
  const bowler = BOWLERS[(over - 1) % BOWLERS.length];
  const delivery = randomDelivery(random);
  let ball;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const latest = await Ball.findOne({ matchId }).sort({ seq: -1 }).select("seq").lean();
    const seq = (latest?.seq || 0) + 1;
    try {
      ball = await Ball.create({
        matchId, cycle, innings: inningsNumber, seq, over,
        ball: deliveriesInOver + 1,
        ...delivery,
        strikeRotation: !delivery.wicket && (
          delivery.runs % 2 === 1 ||
          (["bye", "leg-bye"].includes(delivery.extraType) && delivery.extras % 2 === 1)
        ),
        striker,
        nonStriker,
        bowler,
        facedBall: delivery.extraType !== "wide"
      });
      break;
    } catch (error) {
      if (error.code !== 11000 || attempt === 4) throw error;
    }
  }
  if (!ball) throw new Error("Unable to allocate a ball sequence");

  match = await Match.findOne({ matchId });
  const current = match.innings.find(item => item.innings === inningsNumber);
  current.runs += delivery.runs + delivery.extras;
  current.wickets += delivery.wicket ? 1 : 0;
  current.legalBalls += delivery.legal ? 1 : 0;
  current.extras += delivery.extras;
  await match.save();

  broadcastBall(hub, matchId, { type: "ball", seq: ball.seq, ball: ball.toObject() });
  const completedOver = delivery.legal && current.legalBalls % 6 === 0;
  if (completedOver) await scorePredictions(matchId, cycle, inningsNumber, over, hub);

  const targetReached = inningsNumber === 2 && current.runs >= current.target;
  const inningsComplete = targetReached || current.wickets >= 10 || current.legalBalls >= match.oversLimit * 6;
  if (inningsComplete) {
    await transitionInnings(match, hub);
  } else if (completedOver) {
    await openPredictionWindow(matchId, cycle, inningsNumber, over + 1);
  }

  if (delivery.legal && current.legalBalls % 6 === 0) {
    hub?.broadcast(matchId, { type: "match", match: match.toObject() });
  }

  generateBallCommentary(ball.toObject()).then(async commentary => {
    await Ball.updateOne({ _id: ball._id }, { $set: { commentary } });
    hub?.broadcast(matchId, { type: "commentary", seq: ball.seq, commentary });
  }).catch(error => console.error("Commentary persistence failed:", error.message));
  return ball;
}

async function scorePredictions(matchId, cycle, innings, over, hub) {
  const balls = await Ball.find({ matchId, cycle, innings, over }).lean();
  const runs = balls.reduce((sum, ball) => sum + ball.runs + ball.extras, 0);
  const actualBucket = bucketRuns(runs);
  const predictions = await Prediction.find({ matchId, cycle, innings, over, scored: false });
  for (const prediction of predictions) {
    await Prediction.updateOne(
      { _id: prediction._id, scored: false },
      { $set: { points: predictionPoints(prediction.bucket, actualBucket), scored: true } }
    );
  }
  if (predictions.length) {
    const rows = await Prediction.aggregate([
      { $match: { matchId, cycle } },
      { $group: { _id: "$userId", points: { $sum: "$points" } } },
      { $sort: { points: -1 } },
      { $limit: 50 }
    ]);
    const users = await User.find({ _id: { $in: rows.map(row => row._id) } }).select("name");
    const names = new Map(users.map(user => [String(user._id), user.name]));
    hub?.broadcast(matchId, {
      type: "leaderboard",
      leaderboard: rows.map(row => ({ name: names.get(String(row._id)) || "Fan", points: row.points }))
    });
  }
}

export { BATTERS, BOWLERS };
