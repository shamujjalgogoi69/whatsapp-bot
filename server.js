const express = require("express");
const path = require("path");
require("dotenv").config();

const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.use(express.static(path.join(__dirname, "public")));

const SYSTEM_PROMPT = process.env.SYSTEM_PROMPT || "You are a helpful WhatsApp assistant for an Indian business. Keep replies short, friendly, and professional.";

async function callGrok(userMessage, history) {
  if (history === undefined) history = [];
  const apiKey = process.env.GROK_API_KEY;
  if (!apiKey) return "AI not configured. Owner will contact you soon.";
  const messages = [{ role: "system", content: SYSTEM_PROMPT }, ...history.slice(-6), { role: "user", content: userMessage }];
  try {
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + apiKey },
      body: JSON.stringify({ model: "llama-3.3-70b-versatile", max_tokens: 300, messages }),
    });
    const data = await res.json();
    return data.choices[0].message.content.trim();
  } catch (e) {
    return "Connection error. Please try again.";
  }
}

const sessions = {};

app.get("/", (req, res) => res.send("Zyra Bot is running!"));
app.get("/health", (req, res) => res.json({ status: "ok" }));

app.post("/webhook", async (req, res) => {
  const userMessage = req.body.Body;
  const from = req.body.From;
  console.log("Incoming:", from, "->", userMessage);
  if (!userMessage) return res.sendStatus(200);
  if (!sessions[from]) sessions[from] = [];
  const reply = await callGrok(userMessage, sessions[from]);
  sessions[from].push({ role: "user", content: userMessage });
  sessions[from].push({ role: "assistant", content: reply });
  console.log("Reply:", reply);
  res.type("text/xml").send(`<?xml version="1.0" encoding="UTF-8"?><Response><Message>${reply}</Message></Response>`);
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log("Zyra Bot running on port " + PORT));
