# Missed-Call Text-Back — Backend

This is the real, working backend behind the pitch demo. It:
1. Answers/forwards calls to a Twilio number
2. Texts the caller automatically if nobody picks up
3. Runs the conversation through Claude to qualify the lead
4. Texts the business owner when a lead is qualified

## What you need before this can go live

| Thing | Where to get it | Rough cost |
|---|---|---|
| Twilio account + phone number | twilio.com | ~$1-2/mo per number + ~$0.0079/text |
| Anthropic API key | console.anthropic.com | Pay-per-use, pennies per conversation |
| A place to host this server | Railway, Render, or Fly.io (all have free/cheap tiers) | $0-7/mo |
| The business's real number set to forward, OR their calls routed to the Twilio number | Their phone carrier, or a Twilio "porting" | Varies |

## Setup steps

1. **Buy a Twilio number** in the Twilio console, with Voice + SMS capability.
2. **Copy `.env.example` to `.env`** and fill in your real values.
3. **Install dependencies:**
   ```
   npm install
   ```
4. **Run locally to test:**
   ```
   npm start
   ```
   This starts a server on `localhost:3000`. Twilio needs a public URL to
   reach it — use `ngrok` for local testing:
   ```
   ngrok http 3000
   ```
   Then set your Twilio number's webhooks (in the Twilio console, under
   Phone Numbers -> your number) to:
   - **A call comes in:** `https://<your-ngrok-or-domain>/voice/incoming`
   - **A message comes in:** `https://<your-ngrok-or-domain>/sms/incoming`

5. **Deploy for real** to Railway/Render/Fly so it's always on (ngrok URLs
   expire). Set the same environment variables in their dashboard, then
   point the Twilio webhooks at your deployed URL instead of ngrok.

6. **Route the business's calls.** Easiest version for a pilot: give the
   business a new number (the Twilio one) to put on their Google listing,
   voicemail, etc. More advanced: have their carrier forward their existing
   number to the Twilio number so nothing changes for their customers.

## Customizing per business

Edit the `BUSINESS_PROFILE` object near the top of `server.js` — name,
services, hours, and tone. For running multiple businesses on one backend,
you'd look this up by which Twilio number was called (`req.body.To`)
instead of hardcoding one profile; ask me for that multi-tenant version
once you have more than one client.

## Important limitations to know before selling this

- **Conversation memory is in-memory only** — restarting the server wipes
  active conversations. Fine for a pilot, not fine at scale. Swap in a real
  database before running this unattended for long periods.
- **No real calendar integration** — the AI collects a day/time preference
  but doesn't book anything automatically. The owner still confirms
  manually. Set expectations with the business accordingly.
- **Test thoroughly with your own phone** before pointing a real business's
  number at this. Call it, don't answer, make sure the text arrives, and
  have a full fake conversation with it.
- **You are responsible for costs** — Twilio and Anthropic charge you
  directly per message/call. Build a comfortable margin into your $500/mo
  (or discounted pilot) price; typical costs per business are well under
  $20/month, but check your usage as you go.
