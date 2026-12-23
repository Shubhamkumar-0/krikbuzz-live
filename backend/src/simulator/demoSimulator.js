import Match from "../models/Match.js";
import Ball from "../models/Ball.js";
import Prediction from "../models/Prediction.js";
import { generateBallCommentary } from "../services/ai.js";
import { calculateScore } from "../utils/scoring.js";

let running = false;

export async function ensureDemoMatch() {
  let match = await Match.findOne({ matchId: "demo" });
  if (!match) {
    match = await Match.create({
      matchId: "demo",
      name: "India vs Australia - Live T20",
      teams: ["India", "Australia"],
      innings: [{ innings: 1, battingTeam: "India", bowlingTeam: "Australia" }],
      status: "live"
    });
  }
  return match;
}

export async function startDemoSimulator(io) {
  if (running) return;
  running = true;
  await ensureDemoMatch();
  setInterval(() => generateBall("demo", io).catch(error => console.error("Simulator error:", error.message)), 3000);
}

export async function generateBall(matchId, io) {
  const match = await ensureDemoMatch();
  if (match.matchId !== matchId) throw new Error("Simulator only supports the demo match");
  const innings = match.currentInnings || 1;
  const latest = await Ball.findOne({ matchId, innings }).sort({ seq: -1 });
  const seq = (latest?.seq || 0) + 1;
  const previousLegal = latest ? await Ball.countDocuments({ matchId, innings, legal: true, seq: { $lte: latest.seq } }) : 0;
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
  try {
    ball = await Ball.create({
      matchId, innings, seq, over, ball: ballNumber, runs, extras,
      extraType, wicket, legal, commentary: "Commentary is being prepared..."
    });
  } catch (error) {
    if (error.code === 11000) return generateBall(matchId, io);
    throw error;
  }

  const inningsBalls = await Ball.find({ matchId, innings });
  const score = calculateScore(inningsBalls);
  await Match.updateOne({ matchId }, {
    $set: {
      "innings.0.runs": score.runs,
      "innings.0.wickets": score.wickets,
      "innings.0.legalBalls": score.legalBalls,
      "innings.0.extras": score.extras
    }
  });
  io.to(`match:${matchId}`).emit("ball", { type: "ball", seq: ball.seq, ball });
  if (ball.legal && previousLegal % 6 === 5) await scorePredictions(matchId, innings, over);

  generateBallCommentary(ball.toObject()).then(async commentary => {
    ball.commentary = commentary;
    await ball.save();
    io.to(`match:${matchId}`).emit("commentary", { seq: ball.seq, commentary });
  }).catch(() => {});
  return ball;
}

async function scorePredictions(matchId, innings, over) {
  const balls = await Ball.find({ matchId, innings, over });
  const runs = balls.reduce((sum, ball) => sum + ball.runs + ball.extras, 0);
  const bucket = runs <= 5 ? "0-5" : runs <= 10 ? "6-10" : "11+";
  const buckets = ["0-5", "6-10", "11+"];
  const distances = buckets.map((name, index) => [name, Math.abs(buckets.indexOf(bucket) - index)]);
  const closest = Math.min(...distances.map(([, distance]) => distance));
  const predictions = await Prediction.find({ matchId, innings, over, scored: false });
  for (const prediction of predictions) {
    const distance = distances.find(([name]) => name === prediction.bucket)?.[1] || 99;
    prediction.points = distance === 0 ? 10 : distance === closest && distance > 0 ? 3 : 0;
    prediction.scored = true;
    await prediction.save();
  }
}
