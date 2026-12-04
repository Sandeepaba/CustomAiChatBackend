
import mongoose from "mongoose";

// Conversation ka schema define kar rahe hain
const ConversationSchema = new mongoose.Schema({

  // Visitor ki ID store hogi
  // Isse Visitor collection ke saath relationship banega
  visitorId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Visitor",
    required: true
  },

  // Conversation kab create hui uska date aur time
  createdAt: {
    type: Date,
    default: Date.now
  }
});

// MongoDB model create karna
const Conversation = mongoose.model(
  "Conversation",
  ConversationSchema
);

// ES Module export
export default Conversation;
