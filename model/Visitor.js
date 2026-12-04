
import mongoose from "mongoose";

// Visitor ka schema define kar rahe hain
const VisitorSchema = new mongoose.Schema({

  // Visitor ka naam store hoga
  name: {
    type: String,
    required: true,
    trim: true
  },

  // Visitor ka profession store hoga
  profession: {
    type: String,
    required: true,
    trim: true
  },

  // Visitor ka goal store hoga
  goal: {
    type: String,
    required: true,
    trim: true
  },

  // Visitor kab register hua uska date aur time
  createdAt: {
    type: Date,
    default: Date.now
  }
});

// Visitor ka MongoDB model create karna
const Visitor = mongoose.model("Visitor", VisitorSchema);

// ES Module ke through export karna
export default Visitor;
