
import mongoose from "mongoose";

// Individual chat messages ka schema define karna
const MessageSchema = new mongoose.Schema({

  // Kis conversation ka ye message hai
  conversationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Conversation",
    required: true
  },

  // Message kisne send kiya hai
  // visitor = User ka message
  // ai = AI ka response
  sender: {
    type: String,
    enum: ["visitor", "ai"],
    required: true
  },

  // Actual message text store karna
  text: {
    type: String,
    required: true
  },

  // Message kab send hua uska date aur time
  createdAt: {
    type: Date,
    default: Date.now
  }
});

// MongoDB Message model create karna
const Message = mongoose.model("Message", MessageSchema);

// ES Module export
export default Message;
