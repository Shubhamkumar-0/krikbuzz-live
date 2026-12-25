import { Router } from "express";
import { authRequired, adminRequired } from "../middleware/auth.js";
import { signup, login } from "../controllers/authController.js";
import { listMatches, listPreviousProviderMatches, getMatch, getProviderMatch, getBalls, predict, leaderboard, chatHistory, postChat, askMatch } from "../controllers/matchController.js";
import { getTodaysMatches, isCompletedMatchStatus } from "../services/cricketData.js";
import Match from "../models/Match.js";

const asyncHandler = handler => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);

async function saveProviderFixtures(feed) {
  for (const fixture of feed.matches) {
    const existing = await Match.findOne({ matchId: fixture.id, source: "provider" })
      .select("providerDetails")
      .lean();
    const previousDetails = existing?.providerDetails || {};
    const complete = isCompletedMatchStatus(fixture.status);
    const status = fixture.isLive ? "live" : complete ? "finished" : "scheduled";
    const providerDetails = {
      ...previousDetails,
      ...fixture,
      updatedAt: feed.updatedAt,
      scorecard: Array.isArray(previousDetails.scorecard) ? previousDetails.scorecard : [],
      scorecardAvailable: previousDetails.scorecardAvailable === true,
      scorecardMessage: previousDetails.scorecardMessage || "Open the match centre to check detailed scorecard availability.",
      predictionAvailable: false,
      predictionMessage: "Predictions require verified provider ball-by-ball data.",
      dataFresh: true,
      dataMessage: ""
    };
    await Match.findOneAndUpdate({ matchId: fixture.id }, {
      $set: {
        name: fixture.name,
        teams: fixture.teams,
        source: "provider",
        status,
        currentInnings: Math.max(fixture.score.length, 1),
        providerDetails
      }
    }, { upsert: true, runValidators: true, setDefaultsOnInsert: true });
  }
}

export default function routes(simulateMatch) {
  const router = Router();
  router.get("/health", (req, res) => res.json({ status: "ok" }));
  router.post("/auth/signup", asyncHandler(signup));
  router.post("/auth/login", asyncHandler(login));
  router.get("/matches", asyncHandler(listMatches));
  router.get("/matches/provider/previous", asyncHandler(listPreviousProviderMatches));
  router.get("/matches/today", asyncHandler(async (req, res) => {
    let feed;
    try {
      feed = await getTodaysMatches();
    } catch (error) {
      console.error("Today's cricket feed is unavailable:", error.message);
      const providerBlocked = /blocked for 15 minutes/i.test(error.message);
      return res.status(503).json({
        message: providerBlocked
          ? "CricketData has temporarily blocked requests for 15 minutes. Please wait for the provider cooldown to expire."
          : "Today's cricket feed is temporarily unavailable."
      });
    }
    if (feed.configured) await saveProviderFixtures(feed);
    res.json(feed);
  }));
  router.get("/matches/provider/:id", asyncHandler(getProviderMatch));
  router.get("/matches/:id", asyncHandler(getMatch));
  router.get("/matches/:id/balls", asyncHandler(getBalls));
  router.post("/matches/:id/predictions", authRequired, asyncHandler(predict));
  router.get("/matches/:id/leaderboard", asyncHandler(leaderboard));
  router.get("/matches/:id/chat", asyncHandler(chatHistory));
  router.post("/matches/:id/chat", authRequired, asyncHandler(postChat));
  router.post("/matches/:id/ask", asyncHandler(askMatch));
  router.post("/matches/:id/simulate", authRequired, adminRequired, asyncHandler(async (req, res) => {
    await simulateMatch(req.params.id);
    res.json({ status: "simulation triggered" });
  }));
  router.use((error, req, res, next) => {
    console.error("API request failed:", error.message);
    if (res.headersSent) return next(error);
    res.status(500).json({ message: "Internal server error" });
  });
  return router;
}
