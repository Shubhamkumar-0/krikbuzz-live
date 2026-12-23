import mongoose from "mongoose";

const chatSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  matchId: { type: String, required: true, index: true },
  text: { type: String, required: true, maxlength: 500 },
  moderationStatus: { type: String, enum: ["approved", "blocked"], default: "approved" }
}, { timestamps: true });

export default mongoose.model("ChatMessage", chatSchema);
