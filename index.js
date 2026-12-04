
// ==================== IMPORTS ====================

import cors from "cors";
import dotenv from "dotenv";
import express from "express";
import helmet from "helmet";
import mongoose from "mongoose";
import path from "path";
import Groq from "groq-sdk";
import ratelimit from "express-rate-limit";
import dns from "dns";
import { randomBytes, timingSafeEqual } from "crypto";
import { fileURLToPath } from "url";
import config from "./config.js";

// Database Models
import Message from "./model/Message.js";
import Conversation from "./model/Conversation.js";
import Visitor from "./model/Visitor.js";


// ==================== INITIAL SETUP ====================

dotenv.config();
const adminPassword = process.env.ADMIN_PASSWORD;

if (!adminPassword) {
  console.error("ADMIN_PASSWORD is missing from the server environment.");
  process.exit(1);
}

// ES Module mein __dirname define karna
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// DNS configuration
dns.setServers(["8.8.8.8", "8.8.4.4"]);

// Express application
const app = express();

// Server port
const port = process.env.PORT || 3000;

// Frontend aur backend communication
app.use(
  cors({
    origin: process.env.CLIENT_URL || "http://localhost:5173",
  })
);

// Security headers
app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    frameguard: false,
  })
);

// JSON request body
app.use(express.json());

// Rate limiter
const limiter = ratelimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  message: "Too many requests from this IP, please try again after 15 minutes",
  standardHeaders: true,
  legacyHeaders: false,
});

// API routes ke liye rate limit
app.use("/api/", limiter);

const adminSessions = new Map();
const adminSessionTtlMs = 8 * 60 * 60 * 1000;

const requireAdmin = (request, response, next) => {
  const token = request.get("Authorization")?.replace(/^Bearer\s+/i, "");
  const expiresAt = token && adminSessions.get(token);

  if (!expiresAt || expiresAt <= Date.now()) {
    if (token) {
      adminSessions.delete(token);
    }

    return response.status(401).json({
      error: "Admin session expired. Please log in again.",
    });
  }

  return next();
};


// ==================== STATIC FILES ====================

// Public folder ka path
const publicPath = path.join(__dirname, "public");

const clientDistPath = path.join(__dirname, "..", "client", "dist");
const widgetFramePath = path.join(clientDistPath, "index.html");

// Host website ka path
const hostPagePath = path.join(__dirname, "..", "index.html");

// Public folder ke static files serve karna
app.use(express.static(publicPath));
app.use(express.static(clientDistPath, { index: false }));


// ==================== FRONTEND ROUTES ====================

// Main website
app.get("/", (_request, response) => {
  response.sendFile(hostPagePath, (error) => {
    if (error) {
      console.error("Host page error:", error);
      response.status(404).send("Host index.html file not found.");
    }
  });
});

// Chat widget iframe
app.get("/widget-frame", (_request, response) => {
  response.sendFile(widgetFramePath, (error) => {
    if (error) {
      console.error("Widget frame error:", error);
      if (!response.headersSent) {
        response.status(404).send(
          "Widget app not built. Run npm run build before starting the server."
        );
      }
    }
  });
});


// ==================== GROQ CONFIGURATION ====================

if (!process.env.GROQ_API_KEY) {
  console.error("GROQ_API_KEY is missing in .env file.");
  process.exit(1);
}

const groq = new Groq({
  apiKey: process.env.GROQ_API_KEY,
});


// ==================== MONGODB CONNECTION ====================

const mongoUri =
  process.env.MONGO_URI ||
  (process.env.NODE_ENV === "production"
    ? undefined
    : "mongodb://localhost:27017/BaatcheetDb");

if (!mongoUri) {
  console.error("MONGO_URI is required in production.");
  process.exit(1);
}


// ==================== ROOT API ====================

app.get("/api/health", (_request, response) => {
  const isDatabaseConnected = mongoose.connection.readyState === 1;
  response.status(isDatabaseConnected ? 200 : 503).json({
    status: isDatabaseConnected ? "Connected" : "Unavailable",
  });
});

app.post("/api/admin/login", (request, response) => {
  const password = request.body?.password;

  if (typeof password !== "string") {
    return response.status(400).json({
      error: "Admin password is required.",
    });
  }

  const submittedPassword = Buffer.from(password);
  const configuredPassword = Buffer.from(adminPassword);
  const passwordsMatch =
    submittedPassword.length === configuredPassword.length &&
    timingSafeEqual(submittedPassword, configuredPassword);

  if (!passwordsMatch) {
    return response.status(401).json({
      error: "Access denied.",
    });
  }

  const token = randomBytes(32).toString("hex");
  adminSessions.set(token, Date.now() + adminSessionTtlMs);

  return response.status(200).json({ token });
});


// ==================================================
// API 1: VISITOR ONBOARDING
// ==================================================

app.post("/api/widget/onboard", async (request, response) => {
  const { name, profession, goal } = request.body;

  try {
    if (!name || !profession || !goal) {
      return response.status(400).json({
        error: "Name, profession, and goal are required.",
      });
    }

    // Visitor create karna
    const newVisitor = new Visitor({
      name,
      profession,
      goal,
    });

    await newVisitor.save();

    // Visitor ke liye conversation create karna
    const newConversation = new Conversation({
      visitorId: newVisitor._id,
    });

    await newConversation.save();

    return response.status(201).json({
      visitorId: newVisitor._id,
      conversationId: newConversation._id,
      visitorName: newVisitor.name,
      visitorProfession: newVisitor.profession,
      visitorGoal: newVisitor.goal,
    });

  } catch (error) {
    console.error("Error in onboarding:", error);

    return response.status(500).json({
      error: "Internal server error.",
    });
  }
});


// ==================================================
// API 2: CHAT HISTORY
// ==================================================

app.get("/api/widget/history/:visitorId", async (request, response) => {
  const { visitorId } = request.params;

  try {
    if (!mongoose.Types.ObjectId.isValid(visitorId)) {
      return response.status(400).json({
        error: "Invalid visitor ID",
      });
    }

    // Visitor ki conversation find karna
    const conversation = await Conversation.findOne({
      visitorId,
    }).populate("visitorId");

    if (!conversation) {
      return response.status(404).json({
        error: "Conversation not found for this visitorId",
      });
    }

    // Messages fetch karna
    const messages = await Message.find({
      conversationId: conversation._id,
    }).sort({ createdAt: 1 });

    return response.status(200).json({
      visitorName: conversation.visitorId?.name || "",
      conversationId: conversation._id,

      messages: messages.map((msg) => ({
        sender: msg.sender,
        text: msg.text,
        createdAt: msg.createdAt,
      })),
    });

  } catch (error) {
    console.error("Error fetching chat history:", error);

    return response.status(500).json({
      error: "Internal server error.",
    });
  }
});


// ==================================================
// API 3: CHAT MESSAGE + AI RESPONSE
// ==================================================

app.post("/api/widget/chat", async (request, response) => {
  const { conversationId, visitorId, messages } = request.body;

  try {
    if (
      !conversationId ||
      !visitorId ||
      !Array.isArray(messages) ||
      messages.length === 0
    ) {
      return response.status(400).json({
        error: "conversationId, visitorId and messages array are required",
      });
    }

    if (
      !mongoose.Types.ObjectId.isValid(conversationId) ||
      !mongoose.Types.ObjectId.isValid(visitorId)
    ) {
      return response.status(400).json({
        error: "Invalid conversationId or visitorId",
      });
    }

    // Visitor find karna
    const visitor = await Visitor.findById(visitorId);

    if (!visitor) {
      return response.status(404).json({
        error: "Visitor not found",
      });
    }

    // Conversation verify karna
    const conversation = await Conversation.findOne({
      _id: conversationId,
      visitorId,
    });

    if (!conversation) {
      return response.status(404).json({
        error: "Conversation not found",
      });
    }

    // Latest visitor message validate karna
    const visitorText = messages
      .map((msg) => msg.text)
      .filter((text) => typeof text === "string" && text.trim())
      .join(" ");

    if (!visitorText) {
      return response.status(400).json({
        error: "Message text is required",
      });
    }

    // Visitor message save karna
    const visitorMessage = new Message({
      conversationId,
      sender: "visitor",
      text: visitorText,
    });

    await visitorMessage.save();


    // ==================== CHAT HISTORY ====================

    const pastMessages = await Message.find({
      conversationId,
    }).sort({ createdAt: 1 });

    const formattedMessages = pastMessages.map((msg) => ({
      role: msg.sender === "visitor" ? "user" : "assistant",
      content: msg.text,
    }));


    // ==================== VISITOR CONTEXT ====================

    const visitorContext = `
      Visitor Name: ${visitor.name}
      Profession: ${visitor.profession}
      Goal: ${visitor.goal}
    `;

    const fullSystemInstruction =
      config.FULL_SYSTEM_INSTRUCTION +
      ` Visitor Context: ${visitorContext}`;


    // ==================== AI PROMPT ====================

    const promptMessages = [
      {
        role: "system",
        content: fullSystemInstruction,
      },
      ...formattedMessages,
    ];


    // ==================== GROQ AI RESPONSE ====================

    let aiReply;

    try {
      const completion = await groq.chat.completions.create({
        model: config.GROQ_MODEL,
        messages: promptMessages,
        max_completion_tokens: 1024,
      });

      aiReply = completion.choices[0]?.message?.content;

      if (!aiReply) {
        throw new Error("Groq returned an empty response");
      }

    } catch (error) {
      const providerStatus = Number.isInteger(error?.status)
        ? error.status
        : null;
      let diagnostic = "Groq service request failed. Check the server log for details.";

      if (providerStatus === 401) {
        diagnostic = "Groq rejected the API key. Check GROQ_API_KEY in server/.env.";
      } else if (providerStatus === 404) {
        diagnostic = "The configured Groq model was not found or is no longer available.";
      } else if (providerStatus === 429) {
        diagnostic = "Groq rate limit or quota exceeded.";
      } else if (providerStatus === 400) {
        diagnostic = "Groq rejected the request. Check the server log for details.";
      }

      console.error("Error fetching AI response from Groq:", {
        status: providerStatus,
        code: error?.code,
        message: error instanceof Error ? error.message : String(error),
      });

      return response.status(502).json({
        error: "Error fetching AI response from Groq.",
        details: diagnostic,
        providerStatus,
      });
    }


    // ==================== SAVE AI MESSAGE ====================

    const aiMessage = new Message({
      conversationId,
      sender: "ai",
      text: aiReply,
    });

    await aiMessage.save();

    return response.status(200).json({
      reply: aiReply,
    });

  } catch (error) {
    console.error("Error in chat API:", error);

    return response.status(500).json({
      error: "Internal server error.",
    });
  }
});


// ==================================================
// API 4: ADMIN ANALYTICS
// ==================================================

app.get("/api/analytics", requireAdmin, async (_request, response) => {
  try {
    const totalVisitors = await Visitor.countDocuments();
    const totalConversations = await Conversation.countDocuments();
    const totalMessages = await Message.countDocuments();

    const professionCounts = await Visitor.aggregate([
      {
        $group: {
          _id: "$profession",
          count: { $sum: 1 },
        },
      },
      {
        $sort: { count: -1 },
      },
    ]);

    return response.status(200).json({
      totalVisitors,
      totalConversations,
      totalMessages,
      professionCounts,
    });

  } catch (error) {
    console.error("Error fetching analytics:", error);

    return response.status(500).json({
      error: "Internal server error.",
    });
  }
});


// ==================================================
// API 5: ADMIN CONVERSATIONS
// ==================================================

app.get("/api/conversations", requireAdmin, async (_request, response) => {
  try {
    const conversations = await Conversation.find()
      .populate("visitorId")
      .sort({ createdAt: -1 })
      .limit(50);

    return response.status(200).json(conversations);

  } catch (error) {
    console.error("Error fetching conversations:", error);

    return response.status(500).json({
      error: "Internal server error.",
    });
  }
});


// ==================================================
// API 6: ADMIN CONVERSATION MESSAGES
// ==================================================

app.get("/api/messages/:conversationId", requireAdmin, async (request, response) => {
  const { conversationId } = request.params;

  try {
    if (!mongoose.Types.ObjectId.isValid(conversationId)) {
      return response.status(400).json({
        error: "Invalid conversationId",
      });
    }

    const conversation = await Conversation.findById(
      conversationId
    ).populate("visitorId");

    if (!conversation) {
      return response.status(404).json({
        error: "Conversation not found",
      });
    }

    const messages = await Message.find({
      conversationId,
    }).sort({ createdAt: 1 });

    return response.status(200).json({
      conversation: {
        id: conversation._id,
        visitor: {
          name: conversation.visitorId?.name,
          profession: conversation.visitorId?.profession,
          goal: conversation.visitorId?.goal,
        },

        messages: messages.map((msg) => ({
          sender: msg.sender,
          text: msg.text,
          createdAt: msg.createdAt,
        })),
      },
    });

  } catch (error) {
    console.error("Error fetching messages:", error);

    return response.status(500).json({
      error: "Internal server error.",
    });
  }
});


// ==================== 404 HANDLER ====================

// Unknown API route ko JSON response dena
app.use("/api", (_request, response) => {
  response.status(404).json({
    error: "API route not found",
  });
});

// Unknown non-API route
app.use((_request, response) => {
  response.status(404).send("Page not found.");
});


// ==================== START SERVER ====================

try {
  await mongoose.connect(mongoUri);
  console.log("Connected to MongoDB");

  app.listen(port, () => {
    console.log(`Server listening on http://localhost:${port}`);
  });
} catch (error) {
  console.error("Error connecting to MongoDB:", error);
  process.exit(1);
}
