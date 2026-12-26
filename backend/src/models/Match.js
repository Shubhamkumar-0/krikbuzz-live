import mongoose from "mongoose";

const inningsSchema = new mongoose.Schema({
  innings: { type: Number, default: 1 },
  battingTeam: String,
  bowlingTeam: String,
  runs: { type: Number, default: 0 },
  wickets: { type: Number, default: 0 },
  legalBalls: { type: Number, default: 0 },
  extras: { type: Number, default: 0 },
  target: { type: Number, default: null },
  status: { type: String, default: "live" }
}, { _id: false });

const matchSchema = new mongoose.Schema({
  matchId: { type: String, required: true, unique: true },
  name: { type: String, default: "India vs Australia" },
  teams: { type: [String], required: true },
  innings: { type: [inningsSchema], default: [] },
  status: { type: String, enum: ["live", "innings-break", "finished", "scheduled"], default: "live" },
  currentInnings: { type: Number, default: 1 },
  cycle: { type: Number, default: 1 },
  oversLimit: { type: Number, default: 20 },
  result: { type: String, default: "" },
  cycleCompletedAt: { type: Date, default: null },
}, { timestamps: true });

export default mongoose.model("Match", matchSchema);
