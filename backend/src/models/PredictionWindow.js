import mongoose from "mongoose";

const predictionWindowSchema = new mongoose.Schema({
  matchId: { type: String, required: true },
  cycle: { type: Number, required: true },
  innings: { type: Number, required: true },
  over: { type: Number, required: true },
  status: { type: String, enum: ["open", "locked"], default: "open" },
  pending: { type: Number, default: 0 }
}, { timestamps: true });

predictionWindowSchema.index(
  { matchId: 1, cycle: 1, innings: 1, over: 1 },
  { unique: true }
);

export default mongoose.model("PredictionWindow", predictionWindowSchema);
