import { Router } from "express";
import { authRequired, adminRequired } from "../middleware/auth.js";
import { signup, login } from "../controllers/authController.js";
import { listMatches, getMatch, getProviderMatch, getBalls, predict, leaderboard, chatHistory, postChat, askMatch } from "../controllers/matchController.js";
import { getTodaysMatches } from "../services/cricketData.js";

const asyncHandler = handler => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);

export default function routes(simulateMatch) {
  const router = Router();
  router.get("/health", (req, res) => res.json({ status: "ok" }));
  router.post("/auth/signup", asyncHandler(signup));
  router.post("/auth/login", asyncHandler(login));
  router.get("/matches", asyncHandler(listMatches));
  router.get("/matches/today", asyncHandler(async (req, res) => {
    try {
      res.json(await getTodaysMatches());
    } catch (error) {
      console.error("Today's cricket feed is unavailable:", error.message);
      res.status(503).json({ message: "Today's cricket feed is temporarily unavailable." });
    }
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
