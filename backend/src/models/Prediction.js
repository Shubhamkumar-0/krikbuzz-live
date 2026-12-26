import mongoose from "mongoose";

const predictionSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  matchId: { type: String, required: true },
  cycle: { type: Number, required: true, default: 1 },
  innings: { type: Number, required: true },
  over: { type: Number, required: true },
  bucket: { type: String, enum: ["0-5", "6-10", "11+"], required: true },
  points: { type: Number, default: 0 },
  scored: { type: Boolean, default: false }
}, { timestamps: true });

predictionSchema.index({ userId: 1, matchId: 1, cycle: 1, innings: 1, over: 1 }, { unique: true });
export default mongoose.model("Prediction", predictionSchema);
