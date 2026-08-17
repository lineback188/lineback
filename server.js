// server.js
// Missed-Call Text-Back backend
//
// Flow:
// 1. Customer calls the business's Twilio number.
// 2. If unanswered after RING_SECONDS, Twilio hits /voice/no-answer, which
//    triggers an outbound text to the caller.
// 3. Customer replies -> Twilio hits /sms/incoming -> we call Claude to
//    generate a reply -> we text it back -> conversation continues.
// 4. Once the AI decides the lead is "qualified" (has a job + a day/time),
//    it notifies the business owner via SMS/email.

const express = require("express");
const bodyParser = require("body-parser");
const twilio = require("twilio");
const Anthropic = require("@anthropic-ai/sdk");

const app = express();
app.use(bodyParser.urlencoded({ extended: false }));
app.use(bodyParser.json());

const {
  TWILIO_ACCOUNT_SID,
  TWILIO_API_KEY,
  TWILIO_API_SECRET,
  TWILIO_PHONE_NUMBER,
  ANTHROPIC_API_KEY,
  OWNER_PHONE_NUMBER, // business owner's cell, gets notified of qualified leads
  PORT = 3000,
} = process.env;

const twilioClient = twilio(TWILIO_API_KEY, TWILIO_API_SECRET, {
  accountSid: TWILIO_ACCOUNT_SID,
});
const anthropic = new Anthropic({ apiKey: ANTHROPIC_API_KEY });

// ---- In-memory conversation store ----
// Swap this for a real database (Postgres, SQLite, etc.) before running
// more than one business or restarting the server, since this resets on
// every deploy/restart.
const conversations = {}; // { [customerPhone]: { messages: [...], qualified: bool } }

// ---- Business config ----
// In a multi-tenant version, look this up by the Twilio number that was
// called. For a single business pilot, hardcode it here.
const BUSINESS_PROFILE = {
  name: "Rosa's Landscaping",
  services: "lawn care, landscaping design, irrigation repair, seasonal cleanup",
  hours: "Mon-Sat, 8am-6pm",
  tone: "warm, direct, a little informal — texts like a real person, not corporate",
  bookingNote:
    "We don't have real-time calendar access yet, so just confirm a day/time preference and tell them the owner will confirm.",
};

function systemPrompt() {
  return `You are texting on behalf of ${BUSINESS_PROFILE.name}, a local business.
Services offered: ${BUSINESS_PROFILE.services}.
Hours: ${BUSINESS_PROFILE.hours}.
Tone: ${BUSINESS_PROFILE.tone}.
${BUSINESS_PROFILE.bookingNote}

Goals, in order:
1. Acknowledge the missed call and ask what they need.
2. Figure out what job/service they want.
3. Get a preferred day or time.
4. Confirm you've got it and the owner will follow up.

Keep every reply under 300 characters — this is a text message, not an email.
Never make up prices, exact scheduling slots, or availability you don't know.
When you have both the job type AND a day/time preference, end your reply
with the exact tag [QUALIFIED] on its own line so the system knows to notify
the owner. Do not show that tag to the customer in any other way.`;
}

async function generateReply(customerPhone, incomingText) {
  if (!conversations[customerPhone]) {
    conversations[customerPhone] = { messages: [], qualified: false };
  }
  const convo = conversations[customerPhone];
  convo.messages.push({ role: "user", content: incomingText });

  const response = await anthropic.messages.create({
    model: "claude-sonnet-4-6",
    max_tokens: 300,
    system: systemPrompt(),
    messages: convo.messages,
  });

  let reply = response.content.map((b) => (b.type === "text" ? b.text : "")).join("");

  if (reply.includes("[QUALIFIED]")) {
    convo.qualified = true;
    reply = reply.replace("[QUALIFIED]", "").trim();
    notifyOwner(customerPhone, convo);
  }

  convo.messages.push({ role: "assistant", content: reply });
  return reply;
}

async function notifyOwner(customerPhone, convo) {
  if (!OWNER_PHONE_NUMBER) return;
  const transcript = convo.messages
    .map((m) => `${m.role === "user" ? "Customer" : "AI"}: ${m.content}`)
    .join("\n");

  await twilioClient.messages.create({
    to: OWNER_PHONE_NUMBER,
    from: TWILIO_PHONE_NUMBER,
    body: `New lead captured from ${customerPhone}:\n\n${transcript}\n\n— Reply-worthy, follow up when you can.`,
  });
}

// ---- Twilio voice webhook: called when the business number rings ----
// Configure this URL as the "A call comes in" webhook in the Twilio console.
app.post("/voice/incoming", (req, res) => {
  const twiml = new twilio.twiml.VoiceResponse();
  // Ring the business's real phone (forward), then fall through to
  // no-answer handling if nobody picks up in time.
  const dial = twiml.dial({
    timeout: 20, // seconds before considered "no answer"
    action: "/voice/no-answer",
  });
  dial.number(process.env.BUSINESS_FORWARD_NUMBER || OWNER_PHONE_NUMBER);
  res.type("text/xml").send(twiml.toString());
});

// ---- Called by Twilio when the dial above times out / isn't answered ----
app.post("/voice/no-answer", async (req, res) => {
  const callerNumber = req.body.From;

  await twilioClient.messages.create({
    to: callerNumber,
    from: TWILIO_PHONE_NUMBER,
    body: `Hey! Sorry we missed your call — this is ${BUSINESS_PROFILE.name}. What can we help with?`,
  });

  conversations[callerNumber] = {
    messages: [
      {
        role: "assistant",
        content: `Hey! Sorry we missed your call — this is ${BUSINESS_PROFILE.name}. What can we help with?`,
      },
    ],
    qualified: false,
  };

  const twiml = new twilio.twiml.VoiceResponse();
  twiml.hangup();
  res.type("text/xml").send(twiml.toString());
});

// ---- Twilio SMS webhook: called on every inbound text ----
// Configure this URL as the "A message comes in" webhook in the Twilio console.
app.post("/sms/incoming", async (req, res) => {
  const from = req.body.From;
  const body = req.body.Body;

  try {
    const reply = await generateReply(from, body);
    const twiml = new twilio.twiml.MessagingResponse();
    twiml.message(reply);
    res.type("text/xml").send(twiml.toString());
  } catch (err) {
    console.error("Error generating reply:", err);
    const twiml = new twilio.twiml.MessagingResponse();
    twiml.message(
      "Thanks for the message — we'll follow up shortly! (Our auto-reply hit a snag.)"
    );
    res.type("text/xml").send(twiml.toString());
  }
});

// Simple health check
app.get("/", (req, res) => res.send("Missed-call backend running."));

app.listen(PORT, () => console.log(`Server listening on port ${PORT}`));
