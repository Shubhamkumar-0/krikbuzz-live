import mongoose from "mongoose";

const inningsSchema = new mongoose.Schema({
  innings: { type: Number, default: 1 },
  battingTeam: String,
  bowlingTeam: String,
  runs: { type: Number, default: 0 },
  wickets: { type: Number, default: 0 },
  legalBalls: { type: Number, default: 0 },
  extras: { type: Number, default: 0 },
  status: { type: String, default: "live" }
}, { _id: false });

const matchSchema = new mongoose.Schema({
  matchId: { type: String, required: true, unique: true },
  name: { type: String, default: "India vs Australia" },
  teams: { type: [String], required: true },
  source: { type: String, enum: ["demo", "provider"], default: "demo" },
  innings: { type: [inningsSchema], default: [] },
  status: { type: String, enum: ["live", "innings-break", "finished", "scheduled"], default: "live" },
  currentInnings: { type: Number, default: 1 },
  providerDetails: { type: mongoose.Schema.Types.Mixed, default: null }
}, { timestamps: true });

export default mongoose.model("Match", matchSchema);
