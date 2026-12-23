import Match from "../models/Match.js";
import Ball from "../models/Ball.js";
import Prediction from "../models/Prediction.js";
import ChatMessage from "../models/ChatMessage.js";
import User from "../models/User.js";
import { calculateScore } from "../utils/scoring.js";
import { generateBallCommentary, moderateText } from "../services/ai.js";

export async function listMatches(req, res) {
  res.json(await Match.find().sort({ createdAt: -1 }));
}

export async function getMatch(req, res) {
  const match = await Match.findOne({ matchId: req.params.id });
  if (!match) return res.status(404).json({ message: "Match not found" });
  const balls = await Ball.find({ matchId: match.matchId }).sort({ seq: -1 }).limit(12);
  const inningsBalls = await Ball.find({ matchId: match.matchId, innings: match.currentInnings });
  res.json({ ...match.toObject(), score: calculateScore(inningsBalls), recentBalls: balls.reverse() });
}

export async function getBalls(req, res) {
  const since = Number(req.query.since || 0);
  const balls = await Ball.find({ matchId: req.params.id, seq: { $gt: since } }).sort({ seq: 1 }).limit(1000);
  res.json({ balls });
}

export async function predict(req, res) {
  const { innings, over, bucket } = req.body;
  if (!["0-5", "6-10", "11+"].includes(bucket)) return res.status(400).json({ message: "Invalid bucket" });
  const match = await Match.findOne({ matchId: req.params.id });
  if (!match) return res.status(404).json({ message: "Match not found" });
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

const chatWindows = new Map();
export async function postChat(req, res) {
  const text = String(req.body.text || "").trim();
  if (!text || text.length > 500) return res.status(400).json({ message: "Message must be 1–500 characters" });
  const now = Date.now();
  const key = req.user._id.toString();
  const timestamps = (chatWindows.get(key) || []).filter(time => now - time < 10_000);
  if (timestamps.length >= 5) return res.status(429).json({ message: "Please wait before sending another message" });
  timestamps.push(now);
  chatWindows.set(key, timestamps);
  const moderation = await moderateText(text);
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
  const question = String(req.body.question || "").trim();
  if (!question) return res.status(400).json({ message: "Question is required" });
  const match = await Match.findOne({ matchId: req.params.id });
  if (!match) return res.status(404).json({ message: "Match not found" });
  const balls = await Ball.find({ matchId: req.params.id, innings: match.currentInnings });
  const score = calculateScore(balls);
  const q = question.toLowerCase();
  let answer;
  if (q.includes("score") || q.includes("runs")) answer = `The current score is ${score.runs}/${score.wickets} in ${score.overs} overs.`;
  else if (q.includes("wicket")) answer = `${score.wickets} wicket${score.wickets === 1 ? "" : "s"} have fallen.`;
  else if (q.includes("run rate") || q.includes("rate")) answer = `The current run rate is ${score.runRate}.`;
  else if (q.includes("last over")) {
    const lastOver = Math.floor(score.legalBalls / 6);
    const runs = balls.filter(b => b.over === lastOver).reduce((sum, b) => sum + b.runs + b.extras, 0);
    answer = `${runs} runs were scored in the last over.`;
  } else answer = `Available match data: ${score.runs}/${score.wickets} from ${score.overs} overs, with a run rate of ${score.runRate}.`;
  res.json({ answer });
}
