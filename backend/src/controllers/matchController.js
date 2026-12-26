import Match from "../models/Match.js";
import Ball from "../models/Ball.js";
import Prediction from "../models/Prediction.js";
import ChatMessage from "../models/ChatMessage.js";
import User from "../models/User.js";
import { bucketRuns, calculateScore } from "../utils/scoring.js";
import { generateBallCommentary, generateGroundedAnswer, moderateText } from "../services/ai.js";
import PredictionWindow from "../models/PredictionWindow.js";
import {
  ensurePredictionWindow,
  formatPredictionWindow,
  lockPredictionWindow
} from "../utils/predictionWindow.js";

export async function listMatches(req, res) {
  res.json(await Match.find({ matchId: "demo" }).sort({ createdAt: -1 }));
}

export async function getMatch(req, res) {
  const match = await Match.findOne({ matchId: req.params.id });
  if (!match) return res.status(404).json({ message: "Match not found" });
  const cycleFilter = match.cycle === 1
    ? { $or: [{ cycle: 1 }, { cycle: { $exists: false } }] }
    : { cycle: match.cycle };
  const recentBalls = await Ball.find({ matchId: match.matchId, ...cycleFilter })
    .sort({ seq: -1 }).limit(40).lean();
  const latest = recentBalls[0] || await Ball.findOne({ matchId: match.matchId })
    .sort({ seq: -1 }).select("seq").lean();
  const current = match.innings.find(innings => innings.innings === match.currentInnings);
  const cycleBalls = await Ball.find({
    matchId: match.matchId,
    cycle: match.cycle,
    innings: match.currentInnings
  }).lean();
  const batters = new Map();
  const bowlers = new Map();
  for (const ball of cycleBalls) {
    if (ball.striker) {
      const stats = batters.get(ball.striker) || { name: ball.striker, runs: 0, balls: 0, fours: 0, sixes: 0, dismissals: 0 };
      stats.runs += ball.runs;
      stats.balls += ball.facedBall ? 1 : 0;
      stats.fours += ball.runs === 4 ? 1 : 0;
      stats.sixes += ball.runs === 6 ? 1 : 0;
      stats.dismissals += ball.wicket ? 1 : 0;
      batters.set(ball.striker, stats);
    }
    if (ball.bowler) {
      const stats = bowlers.get(ball.bowler) || { name: ball.bowler, legalBalls: 0, runsConceded: 0, wickets: 0 };
      stats.legalBalls += ball.legal ? 1 : 0;
      stats.runsConceded += ball.runs + (["bye", "leg-bye"].includes(ball.extraType) ? 0 : ball.extras);
      stats.wickets += ball.wicket && ball.wicketType !== "run out" ? 1 : 0;
      bowlers.set(ball.bowler, stats);
    }
  }
  const playerStats = {
    batters: [...batters.values()].map(player => ({
      ...player,
      strikeRate: player.balls ? (player.runs * 100 / player.balls).toFixed(2) : "0.00"
    })).sort((left, right) => right.runs - left.runs),
    bowlers: [...bowlers.values()].map(player => ({
      ...player,
      overs: `${Math.floor(player.legalBalls / 6)}.${player.legalBalls % 6}`,
      economy: player.legalBalls ? (player.runsConceded * 6 / player.legalBalls).toFixed(2) : "0.00"
    })).sort((left, right) => right.wickets - left.wickets || left.runsConceded - right.runsConceded)
  };
  res.json({
    ...match.toObject(),
    score: current ? {
      runs: current.runs,
      wickets: current.wickets,
      legalBalls: current.legalBalls,
      extras: current.extras,
      overs: `${Math.floor(current.legalBalls / 6)}.${current.legalBalls % 6}`,
      runRate: current.legalBalls ? (current.runs * 6 / current.legalBalls).toFixed(2) : "0.00"
    } : calculateScore([]),
    recentBalls: recentBalls.reverse(),
    lastSeq: latest?.seq || 0,
    playerStats
  });
}

export async function getBalls(req, res) {
  const since = Number(req.query.since || 0);
  if (!Number.isSafeInteger(since) || since < 0) return res.status(400).json({ message: "since must be a non-negative sequence number" });
  const query = Ball.find({ matchId: req.params.id, seq: { $gt: since } }).sort({ seq: 1 });
  if (req.query.limit !== undefined) {
    const limit = Number(req.query.limit);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
      return res.status(400).json({ message: "limit must be an integer between 1 and 1000" });
    }
    query.limit(limit);
  }
  const balls = await query;
  res.json({ balls });
}

export async function predict(req, res) {
  const { innings, over, bucket } = req.body || {};
  if (!["0-5", "6-10", "11+"].includes(bucket)) return res.status(400).json({ message: "Invalid bucket" });
  if (!Number.isSafeInteger(innings) || innings < 1 || !Number.isSafeInteger(over) || over < 1) {
    return res.status(400).json({ message: "Innings and over must be positive integers" });
  }
  const match = await Match.findOne({ matchId: req.params.id });
  if (!match) return res.status(404).json({ message: "Match not found" });
  const cycle = req.body?.cycle ?? match.cycle;
  const current = match.innings.find(item => item.innings === match.currentInnings);
  if (match.status !== "live" || cycle !== match.cycle || innings !== match.currentInnings || !current) {
    return res.status(423).json({ message: "Predictions are only open for the current live innings" });
  }
  const currentOver = Math.floor(current.legalBalls / 6) + 1;
  if (over !== currentOver) return res.status(423).json({ message: "Predictions are only open for the upcoming over" });
  const windowQuery = { matchId: match.matchId, cycle, innings, over };
  const hub = req.app.locals.liveHub;
  const window = await ensurePredictionWindow(match.matchId, cycle, innings, over, { hub });
  if (!window || window.status !== "open" || !window.closesAt || window.closesAt.getTime() <= Date.now()) {
    await lockPredictionWindow(match.matchId, cycle, innings, over, { hub });
    return res.status(423).json({ message: "Predictions are locked for this over" });
  }
  const reserved = await PredictionWindow.findOneAndUpdate(
    {
      ...windowQuery,
      status: "open",
      closesAt: { $gt: new Date() }
    },
    { $inc: { pending: 1 } },
    { new: true }
  );
  if (!reserved) {
    await lockPredictionWindow(match.matchId, cycle, innings, over, { hub });
    return res.status(423).json({ message: "Predictions are locked for this over" });
  }
  try {
    await Prediction.create({ userId: req.user._id, matchId: match.matchId, cycle, innings, over, bucket });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: "Prediction already submitted" });
    throw error;
  } finally {
    await PredictionWindow.updateOne(windowQuery, { $inc: { pending: -1 } });
  }
  res.status(201).json({ cycle, innings, over, bucket });
}

export async function myPrediction(req, res) {
  const match = await Match.findOne({ matchId: req.params.id });
  if (!match) return res.status(404).json({ message: "Match not found" });
  const predictions = await Prediction.find({
    userId: req.user._id,
    matchId: match.matchId,
    cycle: match.cycle
  }).sort({ innings: -1, over: -1 }).lean();

  const scoredTargets = predictions
    .filter(item => item.scored)
    .map(item => ({ innings: item.innings, over: item.over }));
  const overRunsMap = new Map();
  if (scoredTargets.length) {
    const totals = await Ball.aggregate([
      {
        $match: {
          matchId: match.matchId,
          cycle: match.cycle,
          $or: scoredTargets
        }
      },
      {
        $group: {
          _id: { innings: "$innings", over: "$over" },
          runs: { $sum: { $add: ["$runs", "$extras"] } }
        }
      }
    ]);
    for (const row of totals) {
      overRunsMap.set(`${row._id.innings}:${row._id.over}`, row.runs);
    }
  }

  const history = predictions.map(item => {
    const runs = item.scored ? (overRunsMap.get(`${item.innings}:${item.over}`) ?? null) : null;
    const actualBucket = runs !== null ? bucketRuns(runs) : null;
    const outcome = !item.scored
      ? "pending"
      : item.points === 10
        ? "exact"
        : item.points === 3
          ? "close"
          : "miss";
    return {
      cycle: item.cycle,
      innings: item.innings,
      over: item.over,
      bucket: item.bucket,
      scored: item.scored,
      points: item.points,
      actualRuns: runs,
      actualBucket,
      outcome
    };
  });
  const totalPoints = history.reduce((sum, item) => sum + (item.scored ? item.points : 0), 0);

  const current = match.innings.find(item => item.innings === match.currentInnings);
  if (!current || match.status !== "live") {
    return res.json({
      cycle: match.cycle,
      innings: match.currentInnings,
      over: null,
      status: "locked",
      openedAt: null,
      closesAt: null,
      serverTime: new Date().toISOString(),
      locked: true,
      prediction: null,
      history,
      totalPoints
    });
  }
  const over = Math.floor(current.legalBalls / 6) + 1;
  const hub = req.app.locals.liveHub;
  const prediction = predictions.find(
    item => item.innings === match.currentInnings && item.over === over
  ) || null;
  let window = await ensurePredictionWindow(
    match.matchId, match.cycle, match.currentInnings, over, { hub }
  );
  const serverTime = new Date();
  const closesAt = window?.closesAt ? new Date(window.closesAt).getTime() : null;
  if (window?.status === "open" && (closesAt === null || closesAt <= serverTime.getTime())) {
    window = await lockPredictionWindow(
      match.matchId, match.cycle, match.currentInnings, over, { hub }
    );
  }
  const formatted = formatPredictionWindow(window, { serverTime });
  res.json({
    cycle: match.cycle,
    innings: match.currentInnings,
    over,
    status: formatted.status,
    openedAt: formatted.openedAt,
    closesAt: formatted.closesAt,
    serverTime: formatted.serverTime,
    locked: formatted.locked,
    prediction: prediction ? { bucket: prediction.bucket, points: prediction.points, scored: prediction.scored } : null,
    history,
    totalPoints
  });
}

export async function leaderboard(req, res) {
  const match = await Match.findOne({ matchId: req.params.id }).select("cycle").lean();
  const rows = await Prediction.aggregate([
    { $match: { matchId: req.params.id, ...(match ? { cycle: match.cycle } : {}) } },
    { $group: { _id: "$userId", points: { $sum: "$points" } } },
    { $sort: { points: -1 } },
    { $limit: 50 }
  ]);
  const users = await User.find({ _id: { $in: rows.map(r => r._id) } }).select("name");
  const names = new Map(users.map(u => [String(u._id), u.name]));
  res.json(rows.map(r => ({ name: names.get(String(r._id)) || "Fan", points: r.points })));
}

export async function chatHistory(req, res) {
  const matchExists = await Match.exists({ matchId: req.params.id });
  if (!matchExists) return res.status(404).json({ message: "Match not found" });
  const messages = await ChatMessage.find({ matchId: req.params.id })
    .sort({ createdAt: -1 })
    .limit(50)
    .populate("userId", "name")
    .lean();
  res.json(messages.reverse().map(message => ({
    id: message._id,
    text: message.text,
    name: message.userId?.name || "Fan",
    timestamp: message.createdAt
  })));
}

const chatWindows = new Map();
export async function postChat(req, res) {
  const text = String(req.body?.text || "").trim();
  if (!text || text.length > 500) return res.status(400).json({ message: "Message must be 1–500 characters" });
  const match = await Match.exists({ matchId: req.params.id });
  if (!match) return res.status(404).json({ message: "Match not found" });
  const now = Date.now();
  const key = req.user._id.toString();
  const timestamps = (chatWindows.get(key) || []).filter(time => now - time < 10_000);
  if (timestamps.length >= 5) return res.status(429).json({ message: "Please wait before sending another message" });
  timestamps.push(now);
  chatWindows.set(key, timestamps);
  let moderation;
  try {
    moderation = await moderateText(text);
  } catch {
    return res.status(503).json({ message: "Chat moderation is temporarily unavailable. Please try again." });
  }
  if (!moderation.approved) return res.status(422).json({ message: moderation.reason || "Message rejected" });
  const message = await ChatMessage.create({ userId: req.user._id, matchId: req.params.id, text });
  await message.populate("userId", "name");
  req.app.locals.liveHub?.broadcast(req.params.id, {
    type: "chat",
    id: message._id,
    text: message.text,
    name: message.userId.name,
    timestamp: message.createdAt
  });
  res.status(201).json({ id: message._id, text, name: req.user.name, timestamp: message.createdAt });
}

export async function askMatch(req, res) {
  const question = String(req.body?.question || "").trim();
  if (!question) return res.status(400).json({ message: "Question is required" });
  const match = await Match.findOne({ matchId: req.params.id });
  if (!match) return res.status(404).json({ message: "Match not found" });
  const balls = await Ball.find({ matchId: req.params.id, cycle: match.cycle, innings: match.currentInnings }).sort({ seq: 1 });
  const score = calculateScore(balls);
  const q = question.toLowerCase();
  let answer = "I can't answer that from the stored match data.";
  const asksUnsupported = /\b(?:which|when|where|why|will|would|could|should|predict|prediction|expect|likely|winner|win|average|partnership)\b/.test(q) ||
    /\bby\s+\w+/.test(q);
  const playerName = [...new Set(balls.flatMap(ball => [ball.striker, ball.bowler]).filter(Boolean))]
    .sort((left, right) => right.length - left.length)
    .find(name => q.includes(name.toLowerCase()));
  if (!asksUnsupported && playerName && /\b(?:wicket|wickets|bowling|bowler|economy)\b/.test(q)) {
    const figures = balls.filter(ball => ball.bowler === playerName);
    const wickets = figures.filter(ball => ball.wicket && ball.wicketType !== "run out").length;
    const legalBalls = figures.filter(ball => ball.legal).length;
    const conceded = figures.reduce((total, ball) => total + ball.runs +
      (["bye", "leg-bye"].includes(ball.extraType) ? 0 : ball.extras), 0);
    answer = `${playerName} has ${wickets} bowler-credited wicket${wickets === 1 ? "" : "s"} and has conceded ${conceded} runs in ${Math.floor(legalBalls / 6)}.${legalBalls % 6} overs.`;
  } else if (!asksUnsupported && playerName) {
    const figures = balls.filter(ball => ball.striker === playerName);
    const runs = figures.reduce((total, ball) => total + ball.runs, 0);
    const faced = figures.filter(ball => ball.facedBall).length;
    const fours = figures.filter(ball => ball.runs === 4).length;
    const sixes = figures.filter(ball => ball.runs === 6).length;
    const strikeRate = faced ? (runs * 100 / faced).toFixed(2) : "0.00";
    answer = `${playerName} has scored ${runs} runs from ${faced} balls (${fours} fours, ${sixes} sixes; strike rate ${strikeRate}).`;
  } else if (!asksUnsupported && /\b(?:top|most|highest|leading|best)\b/.test(q) && /\b(?:scorer|scoring|batter|batsman|runs)\b/.test(q)) {
    const topScorer = await Ball.aggregate([
      { $match: { matchId: req.params.id, cycle: match.cycle, innings: match.currentInnings, striker: { $ne: "" } } },
      { $group: { _id: "$striker", runs: { $sum: "$runs" } } },
      { $sort: { runs: -1, _id: 1 } },
      { $limit: 1 }
    ]);
    answer = topScorer.length
      ? `${topScorer[0]._id} is the top scorer with ${topScorer[0].runs} runs in this innings.`
      : "No batter has scored runs in this innings yet.";
  } else if (!asksUnsupported) {
    if (q.includes("last over") && balls.length) {
      const lastOver = balls[balls.length - 1].over;
      const runs = balls.filter(ball => ball.over === lastOver).reduce((sum, ball) => sum + ball.runs + ball.extras, 0);
      answer = `${runs} runs were recorded in over ${lastOver}.`;
    } else if (q.includes("last ball") && balls.length) {
      const ball = balls[balls.length - 1];
      const legalInOver = balls.filter(item => item.over === ball.over && item.legal).length;
      answer = `The latest delivery (over ${ball.over}.${legalInOver}) added ${ball.runs + ball.extras} run${ball.runs + ball.extras === 1 ? "" : "s"}${ball.wicket ? " and a wicket" : ""}.`;
    } else if (q.includes("score") || q.includes("runs")) answer = `The current score is ${score.runs}/${score.wickets} in ${score.overs} overs.`;
    else if (q.includes("wicket")) answer = `${score.wickets} wicket${score.wickets === 1 ? "" : "s"} have fallen.`;
    else if (q.includes("run rate")) answer = `The current run rate is ${score.runRate}.`;
    else if (q.includes("extra")) answer = `${score.extras} extra${score.extras === 1 ? "" : "s"} have been recorded.`;
    else if (q.includes("boundary")) {
      const fours = balls.filter(ball => ball.runs === 4).length;
      const sixes = balls.filter(ball => ball.runs === 6).length;
      answer = `${fours + sixes} boundaries have been recorded (${fours} fours and ${sixes} sixes).`;
    } else if (q.includes("four") && q.includes("six")) {
      const fours = balls.filter(ball => ball.runs === 4).length;
      const sixes = balls.filter(ball => ball.runs === 6).length;
      answer = `${fours} fours and ${sixes} sixes have been recorded in this innings.`;
    } else if (q.includes("four")) {
      const count = balls.filter(ball => ball.runs === 4).length;
      answer = `${count} four${count === 1 ? "" : "s"} have been recorded in this innings.`;
    } else if (q.includes("six")) {
      const count = balls.filter(ball => ball.runs === 6).length;
      answer = `${count} six${count === 1 ? "" : "es"} have been recorded in this innings.`;
    }
  }
  res.json({ answer: answer === "I can't answer that from the stored match data."
    ? answer
    : await generateGroundedAnswer(question, answer) });
}
