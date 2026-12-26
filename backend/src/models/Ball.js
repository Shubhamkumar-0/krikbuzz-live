import mongoose from "mongoose";

const ballSchema = new mongoose.Schema({
  matchId: { type: String, required: true, index: true },
  cycle: { type: Number, default: 1 },
  innings: { type: Number, required: true },
  seq: { type: Number, required: true },
  over: { type: Number, required: true },
  ball: { type: Number, required: true },
  runs: { type: Number, default: 0 },
  extras: { type: Number, default: 0 },
  extraType: { type: String, enum: ["none", "wide", "no-ball", "bye", "leg-bye"], default: "none" },
  wicket: { type: Boolean, default: false },
  wicketType: { type: String, default: "" },
  strikeRotation: { type: Boolean, default: false },
  legal: { type: Boolean, default: true },
  striker: { type: String, default: "" },
  nonStriker: { type: String, default: "" },
  bowler: { type: String, default: "" },
  facedBall: { type: Boolean, default: true },
  commentary: String
}, { timestamps: true });

ballSchema.index({ matchId: 1, seq: 1 }, { unique: true });
export default mongoose.model("Ball", ballSchema);
