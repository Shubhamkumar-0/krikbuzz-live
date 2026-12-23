import Match from "../models/Match.js";
import Ball from "../models/Ball.js";
import Prediction from "../models/Prediction.js";
import User from "../models/User.js";
import { generateBallCommentary } from "../services/ai.js";
import { bucketRuns, calculateScore, predictionPoints } from "../utils/scoring.js";
import { broadcastBall } from "../sockets/socket.js";

let running = false;
const generationQueues = new Map();
let simulatorTimer;

export async function ensureDemoMatch() {
  const match = await Match.findOneAndUpdate(
    { matchId: "demo" },
    {
      $set: { name: "Demo Match: India vs Australia T20" },
      $setOnInsert: {
        teams: ["India", "Australia"],
        innings: [{ innings: 1, battingTeam: "India", bowlingTeam: "Australia" }],
        status: "live",
        currentInnings: 1
      }
    },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  );
  const innings = match.currentInnings || 1;
  const score = calculateScore(await Ball.find({ matchId: "demo", innings }));
  await Match.updateOne(
    { matchId: "demo", "innings.innings": innings },
    {
      $set: {
        "innings.$[current].runs": score.runs,
        "innings.$[current].wickets": score.wickets,
        "innings.$[current].legalBalls": score.legalBalls,
        "innings.$[current].extras": score.extras
      }
    },
    { arrayFilters: [{ "current.innings": innings }] }
  );
  return Match.findOne({ matchId: "demo" });
}

export async function startDemoSimulator(io) {
  if (running) return () => {};
  await ensureDemoMatch();
  running = true;
  simulatorTimer = setInterval(() => generateBall("demo", io).catch(error => console.error("Simulator error:", error.message)), 3000);
  return () => {
    clearInterval(simulatorTimer);
    simulatorTimer = undefined;
    running = false;
  };
}

export async function generateBall(matchId, io) {
  const previous = generationQueues.get(matchId) || Promise.resolve();
  const current = previous.catch(() => {}).then(() => createBall(matchId, io));
  generationQueues.set(matchId, current);
  try {
    return await current;
  } finally {
    if (generationQueues.get(matchId) === current) generationQueues.delete(matchId);
  }
}

async function createBall(matchId, io) {
  if (matchId !== "demo") throw new Error("Simulator only supports the demo match");
  let match = await Match.findOne({ matchId });
  if (!match) match = await ensureDemoMatch();
  if (match.matchId !== matchId) throw new Error("Simulator only supports the demo match");
  const innings = match.currentInnings || 1;
  const previousLegal = await Ball.countDocuments({ matchId, innings, legal: true });
  const over = Math.floor(previousLegal / 6) + 1;
  const ballNumber = (previousLegal % 6) + 1;
  const roll = Math.random();
  let runs = 0, extras = 0, wicket = false, legal = true, extraType = "none";
  if (roll < 0.15) { runs = 1; }
  else if (roll < 0.28) { runs = 2; }
  else if (roll < 0.38) { runs = 4; }
  else if (roll < 0.43) { runs = 6; }
  else if (roll < 0.47) { wicket = true; }
  else if (roll < 0.54) { extras = 1; extraType = "wide"; legal = false; }
  else if (roll < 0.58) { extras = 1; runs = 1; extraType = "no-ball"; legal = false; }
  let ball;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const latest = await Ball.findOne({ matchId }).sort({ seq: -1 }).select("seq");
    const seq = (latest?.seq || 0) + 1;
    try {
      ball = await Ball.create({
        matchId, innings, seq, over, ball: ballNumber, runs, extras,
        extraType, wicket, legal, commentary: "Commentary is being prepared..."
      });
      break;
    } catch (error) {
      if (error.code !== 11000 || attempt === 4) throw error;
    }
  }
  if (!ball) throw new Error("Unable to allocate a ball sequence");

  await Match.updateOne({ matchId }, {
    $inc: {
      "innings.$[current].runs": runs + extras,
      "innings.$[current].wickets": wicket ? 1 : 0,
      "innings.$[current].legalBalls": legal ? 1 : 0,
      "innings.$[current].extras": extras
    }
  }, { arrayFilters: [{ "current.innings": innings }] });
  if (io) broadcastBall(io, matchId, { type: "ball", seq: ball.seq, ball });
  if (ball.legal && previousLegal % 6 === 5) await scorePredictions(matchId, innings, over, io);

  generateBallCommentary(ball.toObject()).then(async commentary => {
    ball.commentary = commentary;
    await ball.save();
    io?.to(`match:${matchId}`).emit("commentary", { seq: ball.seq, commentary });
  }).catch(error => console.error("Commentary persistence failed:", error.message));
  return ball;
}

async function scorePredictions(matchId, innings, over, io) {
  const balls = await Ball.find({ matchId, innings, over });
  const runs = balls.reduce((sum, ball) => sum + ball.runs + ball.extras, 0);
  const bucket = bucketRuns(runs);
  const predictions = await Prediction.find({ matchId, innings, over, scored: false });
  for (const prediction of predictions) {
    await Prediction.updateOne(
      { _id: prediction._id, scored: false },
      { $set: { points: predictionPoints(prediction.bucket, bucket), scored: true } }
    );
  }
  if (predictions.length) {
    const rows = await Prediction.aggregate([
      { $match: { matchId } },
      { $group: { _id: "$userId", points: { $sum: "$points" } } },
      { $sort: { points: -1 } },
      { $limit: 50 }
    ]);
    const users = await User.find({ _id: { $in: rows.map(row => row._id) } }).select("name");
    const names = new Map(users.map(user => [String(user._id), user.name]));
    io?.to(`match:${matchId}`).emit("leaderboard", rows.map(row => ({
      name: names.get(String(row._id)) || "Fan",
      points: row.points
    })));
  }
}
