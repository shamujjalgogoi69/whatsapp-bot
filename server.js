const express = require("express");
const path = require("path");
const twilio = require("twilio");
require("dotenv").config();

const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: false })); // Required for Twilio
app.use(express.static(path.join(__dirname, "public")));

// ── Business config ────────────────────────────────────────────
const BUSINESS_CONFIG = {
  name: process.env.BUSINESS_NAME || "Your Business",
  ownerPhone: process.env.OWNER_PHONE || "",   // owner WhatsApp number
  systemPrompt: process.env.SYSTEM_PROMPT ||
    "You are a helpful WhatsApp assistant for an Indian business. " +
    "Keep replies short, friendly, and professional. " +
    "If you cannot answer, say the owner will contact them soon.",
};

// ── Urgent keyword detection ────────────────────────────────────
const URGENT_KEYWORDS = [
  "urgent", "emergency", "asap", "help", "problem",
  "complaint", "refund", "cancel", "not working", "broken",
  "जरूरी", "मदद", "समस्या",
];

function isUrgent(message) {
  const lower = message.toLowerCase();
  return URGENT_KEYWORDS.some((k) => lower.includes(k));
}

// ── Call Groq API ───────────────────────────────────────────────
async function callGrok(userMessage, history) {
  if (history === undefined) history = [];
  const apiKey = process.env.GROK_API_KEY;
  if (!apiKey) {
    return "Sorry, AI service is not configured. The owner will contact you shortly.";
  }

  const messages = [
    { role: "system", content: BUSINESS_CONFIG.systemPrompt },
    ...history.slice(-6),
    { role: "user", content: userMessage },
  ];

  try {
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + apiKey,
      },
      body: JSON.stringify({
        model: "llama-3.3-70b-versatile",
        max_tokens: 300,
        messages: messages,
      }),
    });

    if (!res.ok) {
      const err = await res.text();
      console.error("Groq error:", err);
      return "I'm having trouble right now. The owner will get back to you soon.";
    }

    const data = await res.json();
    return data.choices[0].message.content.trim();
  } catch (e) {
    console.error("Fetch error:", e.message);
    return "Connection error. Please try again shortly.";
  }
}

// ── In-memory conversation store ───────────────────────────────
const sessions = {};   // sessionId → { history, urgentFlagged }

// ── Twilio WhatsApp Webhook ─────────────────────────────────────
app.post("/webhook", async (req, res) => {
  const userMessage = req.body.Body;
  const from = req.body.From; // e.g. whatsapp:+91XXXXXXXXXX

  console.log("📩 Incoming message from:", from, "→", userMessage);

  if (!userMessage) {
    return res.sendStatus(200);
  }

  const sessionId = from;

  // Init session
  if (!sessions[sessionId]) {
    sessions[sessionId] = { history: [], urgentFlagged: false };
  }
  const session = sessions[sessionId];

  // Urgent detection
  if (isUrgent(userMessage) && !session.urgentFlagged) {
    session.urgentFlagged = true;
    console.log("\n⚠️  URGENT ALERT from", from, ":", userMessage, "\n");
  }

  // Get AI reply
  const botReply = await callGrok(userMessage, session.history);

  // Save to history
  session.history.push({ role: "user", content: userMessage });
  session.history.push({ role: "assistant", content: botReply });
  if (session.history.length > 20) session.history = session.history.slice(-20);

  console.log("🤖 Bot reply:", botReply);

  // Send reply via Twilio TwiML
  const twiml = new twilio.twiml.MessagingResponse();
  twiml.message(botReply);
  res.type("text/xml").send(twiml.toString());
});

// ── Chat endpoint (for web UI) ──────────────────────────────────
app.post("/chat", async (req, res) => {
  const { message, sessionId = "default" } = req.body;

  if (!message || !message.trim()) {
    return res.status(400).json({ error: "Message is required" });
  }

  // Init session
  if (!sessions[sessionId]) {
    sessions[sessionId] = { history: [], urgentFlagged: false };
  }
  const session = sessions[sessionId];

  // Urgent detection
  const urgent = isUrgent(message);
  let ownerAlert = null;

  if (urgent && !session.urgentFlagged) {
    session.urgentFlagged = true;
    ownerAlert = {
      triggered: true,
      message: "URGENT: " + message,
      ownerPhone: BUSINESS_CONFIG.ownerPhone,
    };
    console.log("\n⚠️  URGENT ALERT:", ownerAlert.message, "\n");
  }

  // Get AI reply
  const botReply = await callGrok(message, session.history);

  // Save to history
  session.history.push({ role: "user", content: message });
  session.history.push({ role: "assistant", content: botReply });

  // Keep history from growing too large
  if (session.history.length > 20) session.history = session.history.slice(-20);

  res.json({
    user: message,
    bot: botReply,
    urgent,
    ownerAlert,
    sessionId,
  });
});

// ── Reset session ───────────────────────────────────────────────
app.post("/reset", (req, res) => {
  const { sessionId = "default" } = req.body;
  sessions[sessionId] = { history: [], urgentFlagged: false };
  res.json({ success: true });
});

// ── Health check ────────────────────────────────────────────────
app.get("/health", (_, res) => res.json({ status: "ok" }));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () =>
  console.log(`\n🤖 Zyra Bot running → http://localhost:${PORT}\n`)
);
