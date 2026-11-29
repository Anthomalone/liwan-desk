# Liwan Desk: a WhatsApp agent for a clinic, with code in control

Liwan Desk answers a dental clinic's routine WhatsApp questions (prices, opening hours, bookings) around the clock, in English or Arabic, and hands everything else to the receptionist with the reason. It is a concept built by [Anthony Malon](https://www.linkedin.com/in/anthonymalon) to show how AI can take routine work off front-desk staff **without letting the model decide anything that matters**.

![Liwan Desk demo: the patient's chat on the left, the receptionist's hand-over list and every step of the agent on the right](docs/images/liwan-desk-demo.png)

*Left: the patient's WhatsApp chat (simulated). Right: messages handed to a person, and every step the agent took for each message. All data is made up.*

> **Live demo:** not public yet (see "Status" below). I'm happy to walk through it live: [LinkedIn](https://www.linkedin.com/in/anthonymalon).

## The problem

A clinic's WhatsApp fills up with the same questions: how much is a cleaning, are you open on Friday, can I come tomorrow at 5. Staff answer them by hand between patients, replies come late, and bookings are lost. A chatbot that "makes things up" is not acceptable in healthcare: a wrong price or a promised slot that doesn't exist is worse than no answer.

## How it works

1. **Sort the message.** A classifier (Jev, with Claude as a fallback) decides what the patient is asking: a price, opening hours, a booking, or something else. Low confidence means "not sure", and "not sure" goes to a person.
2. **Apply the clinic's rules in code.** Prices, opening hours and free slots live in plain code (`lib/clinic.ts`), not in a prompt. Code checks whether the treatment is on the price list and whether the clinic is open at the requested time. Safety words (pain, bleeding, emergency) always go to a person.
3. **Let Claude write, not decide.** Claude writes a short, warm reply using placeholders such as `[PRICE_1]`. Only the code fills in prices, days and times, so the model can't invent a number.
4. **Check every reply before it's sent.** Code checks the reply's words and numbers (`lib/replycheck.ts`). If a check fails, Claude gets one more try; a second failure goes to a person.
5. **Hand over with the reason.** Anything uncertain gets a polite holding reply and lands in the receptionist's list with the reason ("could not be sorted", "safety words", "check failed").
6. **Show every step and its cost.** The right-hand panel lists each step for each message, including model calls with their cost, so the clinic can see what the agent did and what it cost.

## How the public demo uses AI

On the public site Claude only **reads** the message (typos and follow-ups included), through Netlify's AI Gateway on free credits. Every reply is a pre-written sentence filled in by code, so the model cannot invent a price or a promise. Code guards send symptoms, complaints, existing appointments and charge questions to a person without asking the model. If the AI cannot be reached, keyword rules (`lib/templates.ts`) answer instead.

The version where Claude also writes the reply (with Jev for sorting) runs with `AI_MODE=live` and your own keys, on your own computer only (`npm run dev`).

## Why it matters for a clinic

- **Staff handle exceptions only:** routine questions are answered instantly, 24/7.
- **No invented facts:** prices, hours and slots always come from the clinic's own data.
- **Safe by default:** when in doubt, a person decides.
- **Cost you can see:** every message's AI cost is logged.

## Built with

Next.js, TypeScript, Claude API (Anthropic), Jev (TypeSafe) classifier, zod validation, GitHub Actions checks. Times are handled in the Asia/Dubai time zone; Arabic digits and spellings are normalised before checks.

## Status

- Working: WhatsApp simulator page (`/phone`), message sorting, clinic rules, checked replies (no-AI demo or Claude), hand-over list, step-by-step panel.
- In progress: a locked-down database (Supabase) for patients, appointments and conversation history.
- Not yet: connection to real WhatsApp. The AI version stays off public servers until request signing, rate limits and spending caps are in place, so no one can run up AI costs.

## Run it on your own machine

```bash
npm install
npm run dev
```

Then open `http://localhost:3000/phone` on the same computer. No keys are needed for the keyword mode. For the full AI version, set `AI_MODE=live` and the API keys in `.env.local` (see `.env.example`); they are never committed.

All patient names, numbers and messages in this project are made up.
