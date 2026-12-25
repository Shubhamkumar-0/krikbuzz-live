import Match from "../models/Match.js";
import Ball from "../models/Ball.js";
import Prediction from "../models/Prediction.js";
import ChatMessage from "../models/ChatMessage.js";
import User from "../models/User.js";
import { calculateScore } from "../utils/scoring.js";
import { generateBallCommentary, generateGroundedAnswer, moderateText } from "../services/ai.js";
import { getLiveMatchDetails, isCompletedMatchStatus } from "../services/cricketData.js";

function savedProviderMatchDetails(match) {
  const savedDetails = match.providerDetails && typeof match.providerDetails === "object"
    ? match.providerDetails
    : {};
  return {
    ...savedDetails,
    id: match.matchId,
    name: match.name,
    teams: match.teams,
    status: savedDetails.status || `Saved status: ${match.status}`,
    isLive: false,
    venue: savedDetails.venue || null,
    date: savedDetails.date || null,
    dateTimeGMT: savedDetails.dateTimeGMT || null,
    fantasyEnabled: savedDetails.fantasyEnabled === true,
    score: Array.isArray(savedDetails.score) ? savedDetails.score : [],
    updatedAt: savedDetails.updatedAt || match.updatedAt,
    scorecard: Array.isArray(savedDetails.scorecard) ? savedDetails.scorecard : [],
    scorecardAvailable: savedDetails.scorecardAvailable === true,
    scorecardMessage: savedDetails.scorecardMessage || "The current scorecard is unavailable while provider data cannot be refreshed.",
    predictionAvailable: false,
    predictionMessage: savedDetails.predictionMessage || "Predictions are disabled without current verified provider ball-by-ball data.",
    dataFresh: false,
    dataMessage: "Showing saved match details only. Current score and status could not be refreshed from CricketData."
  };
}

export async function listMatches(req, res) {
  res.json(await Match.find().sort({ createdAt: -1 }));
}

export async function listPreviousProviderMatches(req, res) {
  const matches = await Match.find({ source: "provider", status: "finished" })
    .sort({ updatedAt: -1 })
    .limit(20)
    .lean();
  res.json(matches.map(match => {
    const details = match.providerDetails && typeof match.providerDetails === "object"
      ? match.providerDetails
      : {};
    return {
      ...details,
      id: match.matchId,
      name: match.name,
      teams: match.teams,
      status: details.status || "Completed",
      isLive: false,
      score: Array.isArray(details.score) ? details.score : [],
      scorecard: Array.isArray(details.scorecard) ? details.scorecard : [],
      scorecardAvailable: details.scorecardAvailable === true,
      updatedAt: details.updatedAt || match.updatedAt
    };
  }));
}

export async function getMatch(req, res) {
  const match = await Match.findOne({ matchId: req.params.id });
  if (!match) return res.status(404).json({ message: "Match not found" });
  const balls = await Ball.find({ matchId: match.matchId }).sort({ seq: -1 }).limit(12);
  const inningsBalls = await Ball.find({ matchId: match.matchId, innings: match.currentInnings });
  res.json({ ...match.toObject(), score: calculateScore(inningsBalls), recentBalls: balls.reverse() });
}

export async function getProviderMatch(req, res) {
  const savedMatch = await Match.findOne({ matchId: req.params.id, source: "provider" });
  let details;
  try {
    details = await getLiveMatchDetails(req.params.id);
  } catch (error) {
    console.error("Provider match details are unavailable:", error.message);
    if (savedMatch) return res.json(savedProviderMatchDetails(savedMatch));
    const providerBlocked = /blocked for 15 minutes/i.test(error.message);
    return res.status(503).json({
      message: providerBlocked
        ? "CricketData has temporarily blocked requests for 15 minutes. Please wait for the provider cooldown to expire."
        : "Provider match details are temporarily unavailable."
    });
  }
  if (!details) {
    if (savedMatch) return res.json(savedProviderMatchDetails(savedMatch));
    return res.status(404).json({ message: "Provider match is no longer available from today's fixtures." });
  }
  const status = details.isLive ? "live" : isCompletedMatchStatus(details.status)
    ? "finished"
    : "scheduled";
  await Match.findOneAndUpdate({ matchId: details.id }, {
    $set: {
      name: details.name,
      teams: details.teams,
      source: "provider",
      status,
      currentInnings: Math.max(details.score.length, 1),
      providerDetails: details
    }
  }, { upsert: true, runValidators: true, setDefaultsOnInsert: true });
  res.json(details);
}

export async function getBalls(req, res) {
  const since = Number(req.query.since || 0);
  if (!Number.isSafeInteger(since) || since < 0) return res.status(400).json({ message: "since must be a non-negative sequence number" });
  const balls = await Ball.find({ matchId: req.params.id, seq: { $gt: since } }).sort({ seq: 1 }).limit(1000);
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
  if (match.source === "provider") {
    return res.status(423).json({ message: "Predictions require verified provider ball-by-ball data, which is unavailable for this match." });
  }
  if (innings !== match.currentInnings) return res.status(400).json({ message: "Predictions are only available for the current innings" });
  const legalBalls = await Ball.countDocuments({ matchId: match.matchId, innings, legal: true });
  const currentOver = Math.floor(legalBalls / 6) + 1;
  if (over !== currentOver) return res.status(423).json({ message: "Predictions are only open for the upcoming over" });
  const ballCount = await Ball.countDocuments({ matchId: match.matchId, innings, over });
  if (ballCount > 0) return res.status(423).json({ message: "Predictions are locked for this over" });
  try {
    await Prediction.create({ userId: req.user._id, matchId: match.matchId, innings, over, bucket });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: "Prediction already submitted" });
    throw error;
  }
  res.status(201).json({ innings, over, bucket });
}

export async function leaderboard(req, res) {
  const rows = await Prediction.aggregate([
    { $match: { matchId: req.params.id } },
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
  req.app.locals.io?.to(`match:${req.params.id}`).emit("chat", {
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
  const balls = await Ball.find({ matchId: req.params.id, innings: match.currentInnings }).sort({ seq: 1 });
  const score = calculateScore(balls);
  const q = question.toLowerCase();
  let answer = "I can't answer that from the stored match data.";
  const asksUnsupported = /\b(?:who|which|when|where|why|will|would|could|should|predict|prediction|expect|likely|winner|win|most|highest|lowest|average|player|batter|bowler|team|partnership|strike rate)\b/.test(q) ||
    /\bby\s+\w+/.test(q);
  if (!asksUnsupported) {
    if (q.includes("last over") && balls.length) {
      const lastOver = balls[balls.length - 1].over;
      const runs = balls.filter(ball => ball.over === lastOver).reduce((sum, ball) => sum + ball.runs + ball.extras, 0);
      answer = `${runs} runs were recorded in over ${lastOver}.`;
    } else if (q.includes("last ball") && balls.length) {
      const ball = balls[balls.length - 1];
      answer = `The latest delivery (over ${ball.over}.${ball.ball}) added ${ball.runs + ball.extras} run${ball.runs + ball.extras === 1 ? "" : "s"}${ball.wicket ? " and a wicket" : ""}.`;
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
