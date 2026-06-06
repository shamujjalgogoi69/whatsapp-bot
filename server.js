const express = require("express");
const path = require("path");
require("dotenv").config();
const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));
const BUSINESS_CONFIG = {
  name: process.env.BUSINESS_NAME || "Your Business",
  systemPrompt: process.env.SYSTEM_PROMPT || "You are a helpful WhatsApp assistant for an Indian business. Keep replies short and friendly. If you cannot answer, say the owner will contact them soon.",
};
const URGENT = ["urgent","emergency","asap","problem","complaint","refund","cancel","not working","broken"];
function isUrgent(msg){ return URGENT.some(k => msg.toLowerCase().includes(k)); }
async function callGroq(userMessage, history){
  const apiKey = process.env.GROK_API_KEY;
  if(!apiKey) return "AI not configured. Owner will contact you soon.";
  const messages = [{role:"system",content:BUSINESS_CONFIG.systemPrompt},...history.slice(-6),{role:"user",content:userMessage}];
  try{
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions",{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+apiKey},body:JSON.stringify({model:"llama-3.3-70b-versatile",max_tokens:300,messages:messages})});
    if(!res.ok){const err=await res.text();console.error("Groq error:",err);return "Having trouble. Owner will contact you soon.";}
    const data = await res.json();
    return data.choices[0].message.content.trim();
  }catch(e){console.error("Error:",e.message);return "Connection error. Try again.";}
}
const sessions = {};
app.post("/chat", async (req,res) => {
  const {message, sessionId="default"} = req.body;
  if(!message||!message.trim()) return res.status(400).json({error:"Message required"});
  if(!sessions[sessionId]) sessions[sessionId]={history:[],urgentFlagged:false};
  const session = sessions[sessionId];
  const urgent = isUrgent(message);
  let ownerAlert = null;
  if(urgent&&!session.urgentFlagged){session.urgentFlagged=true;ownerAlert={triggered:true};console.log("URGENT:",message);}
  const botReply = await callGroq(message, session.history);
  session.history.push({role:"user",content:message});
  session.history.push({role:"assistant",content:botReply});
  if(session.history.length>20) session.history=session.history.slice(-20);
  res.json({user:message,bot:botReply,urgent,ownerAlert,sessionId});
});
app.post("/reset",(req,res)=>{const{sessionId="default"}=req.body;sessions[sessionId]={history:[],urgentFlagged:false};res.json({success:true});});
app.get("/health",(_,res)=>res.json({status:"ok"}));
const PORT = process.env.PORT||3000;
app.listen(PORT,function(){console.log("Zyra Bot running on http://localhost:"+PORT);});

const twilio = require('twilio');
app.use(require('express').urlencoded({extended: false}));
app.post('/whatsapp', async (req, res) => {
  const incomingMsg = req.body.Body;
  const from = req.body.From;
  if(!sessions[from]) sessions[from] = {history:[], urgentFlagged:false};
  const session = sessions[from];
  const botReply = await callGroq(incomingMsg, session.history);
  session.history.push({role:'user', content:incomingMsg});
  session.history.push({role:'assistant', content:botReply});
  const twiml = new twilio.twiml.MessagingResponse();
  twiml.message(botReply);
  res.type('text/xml');
  res.send(twiml.toString());
});
