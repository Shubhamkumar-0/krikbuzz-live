import { Router } from "express";
import { authRequired, adminRequired } from "../middleware/auth.js";
import { signup, login } from "../controllers/authController.js";
import { listMatches, getMatch, getBalls, predict, leaderboard, postChat, askMatch } from "../controllers/matchController.js";

export default function routes(simulateMatch) {
  const router = Router();
  router.get("/health", (req, res) => res.json({ status: "ok" }));
  router.post("/auth/signup", signup);
  router.post("/auth/login", login);
  router.get("/matches", listMatches);
  router.get("/matches/:id", getMatch);
  router.get("/matches/:id/balls", getBalls);
  router.post("/matches/:id/predictions", authRequired, predict);
  router.get("/matches/:id/leaderboard", leaderboard);
  router.post("/matches/:id/chat", authRequired, postChat);
  router.post("/matches/:id/ask", askMatch);
  router.post("/matches/:id/simulate", authRequired, adminRequired, async (req, res) => {
    await simulateMatch(req.params.id);
    res.json({ status: "simulation triggered" });
  });
  return router;
}
