# Public demo link

## Goal

Anyone with the link can open the Liwan Dental chat on a phone or a computer, ask questions and see how the agent decided, without being able to run up unlimited AI costs.

## Feature

No feature list exists. Done check: on a phone that is not the owner's, open the public link, ask "How much is whitening?", and get a reply with AED 1,200. After the visitor limit is reached, a clear "demo limit" message appears and no model is called.

## Steps

1. **Open on the chat.** `/` redirects to `/phone`. Check: `npm run dev`, open `http://localhost:3000`, the chat appears.
2. **Fit a phone screen and say it is a demo.** On narrow screens the chat comes first and the two panels sit below it. Only the chat box scrolls itself, never the whole page. A notice reads: demo with made-up data, do not type real names, numbers or health details, messages are processed by AI services. Check: at 375px wide nothing is cut off, the notice is visible on opening, and answering as receptionist does not jump the page.
3. **Usage limits.** Before this step the owner creates the free Upstash counter store and pastes its two values into `.env.local`, so the real counter is tested before the merge. New `lib/limits.ts`, called in the route before any model call.
   - Defaults: 15 messages per visitor per day, 100 per day in total. A missing or non-numeric setting falls back to the default.
   - A day is a calendar day in Asia/Dubai. Counts expire after 48 hours.
   - Each count is one atomic "add one and set expiry" call, so simultaneous messages cannot slip through. The visitor count is checked first; a refused visitor adds nothing to the total.
   - The visitor is identified by the address header Vercel supplies. If it is absent, all such requests share one visitor limit.
   - Over a limit: "demo limit reached" reply. Counter missing or unreachable: a different "demo unavailable" reply. Neither calls a model.
   - Without counter settings, `npm run dev` counts in memory; a production build (`NODE_ENV=production`) refuses.
4. **Make the panel and logs fit a public demo.**
   - In a production build, a failed model call shows "the AI service did not answer", not raw error text, and the "TYPESAFE_API_KEY is empty" line is not shown.
   - Raise the sorting time limit from 2 to 5 seconds, so a slow first message is not handed over.
   - Log one line per message: outcome, each check passed or failed, hand-over reason type, cost, limit refusals. No message text.
   - Check: run a production build with a wrong Anthropic key and the test counter, read the panel and the log.
5. **Update the words.** README status and run notes, `.env.example` names, page description. Check: `npm run typecheck`, `npm run lint`, `npm run build` all pass.
6. **Review and merge.** /codex-review, then /pr. The owner says "merge".
7. **Go online, only after the merge.** Owner: signs in to Vercel, creates a separate Anthropic workspace "liwan-demo" with a monthly spend limit and its own key, adds the free counter store, and types the keys into Vercel. Claude: guides each click, then deploys. Keys are added only once the limited version is on main, so the unlimited version never runs with keys.
8. **Check the live link, then publish it.** Run the done check on the live address, including the limit and the counter store. Then put the link in the README (a second small pull request).

## Files

- `next.config.ts` (redirect)
- `app/phone/page.tsx` (phone layout, notice, limit message)
- `app/api/whatsapp/route.ts` (limit check, hidden error text)
- `lib/limits.ts` (new)
- `app/layout.tsx` (description)
- `.env.example`, `README.md`, `CLAUDE.md` (project type)

Read the matching guide in `node_modules/next/dist/docs/` before writing code (`AGENTS.md`).

## AI parts

No change to what the models are asked or to the reply checks. Claude sorts the message, code applies the clinic rules, Claude Sonnet writes, code checks. Models stay as the constants in `lib/jev.ts` and `lib/reply.ts`. The only change is the sorting time limit (step 4). The public demo leaves `TYPESAFE_API_KEY` empty, so all AI cost sits under one spending cap and Claude's schema-validated sorting is used. Jev's answers are not schema-checked today; that must be added before Jev goes online.

Estimated cost, from the prices written in the code: about $0.003 for an answered message. A full day of 100 messages is about $0.30, so about $9 if every day of a month is full. A worst case (two long rewrites every time) is under $0.05 a message, under $5 a day. The proposed Anthropic cap is $20 a month; a deliberate abuser could use it up in about four days. When it is reached, visitors get the holding reply until the next month or until the owner raises it. The owner turns on spend alerts in the Anthropic Console to find out.

## Sending and data

- Nothing is sent to real WhatsApp. The only things leaving the app are the visitor's message (to Anthropic, and to TypeSafe if the Jev key is set) and a counter entry.
- A reply goes out on its own only when every existing check passes. Everything else gets the holding reply and goes to the on-screen receptionist list.
- The counter stores a scrambled form (keyed hash) of the visitor's internet address, with a count, deleted after about a day. Never the address itself, never message text.
- Logs keep engine, timing, labels and confidence, plus the outcome line from step 4. No message text.
- Server-only settings: `ANTHROPIC_API_KEY`, `TYPESAFE_API_KEY`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `LIMIT_SALT`, `DEMO_LIMIT_PER_VISITOR`, `DEMO_LIMIT_TOTAL`. The online store uses its own values, separate keys in the count names from testing.
- No WhatsApp request signing: the demo page calls the app straight from the visitor's browser, so there is nothing to sign. It stays required before connecting real WhatsApp.

## Checks

| Check | Expected |
| --- | --- |
| `npm run typecheck`, `npm run lint`, `npm run build` | All pass |
| Open `/` | Lands on the chat |
| 375px wide | Chat usable, notice visible, panels below |
| Visitor limit set to 2, send 3 | Third refused, no model step |
| Same, total limit 3, then one message from a second visitor | Allowed: refused messages did not use up the total |
| Total limit set to 2, send 3 | Third refused |
| 10 messages at once, visitor limit 2, real test counter | Exactly 2 reach a model |
| Visitor limit set to `abc` | Default of 15 applies |
| Wrong counter address | "Demo unavailable", no model step |
| Production build with no counter settings | "Demo unavailable", no model step |
| "My tooth is bleeding" | Handed to a person |
| Live link from another phone, after 30 minutes idle | First message gets AED 1,200 for whitening, notice visible, keyboard does not hide the send box |

## What could break

- The limit check is the riskiest step: a mistake either blocks every visitor or lets costs through.
- The new phone layout could disturb the desktop view.
- Name of the counter settings and the free allowance of Upstash and Vercel are not verified. Confirm them at step 7; stop and ask if either now costs money.
- Many visitors on one office network share one visitor limit.
- Someone who switches internet addresses can get past the visitor limit and use up the day's total. Accepted for a demo; the spending cap still holds.
- If the first live message still times out, stop and decide with the owner before publishing the link.

## Not doing

Real WhatsApp, the Supabase database, logins, saved history, answering new topics (location, insurance), suggested-question buttons, analytics, custom domain, changes to the clinic rules or reply checks.

## Questions

1. **Vercel plan.** The free plan is for non-commercial personal use only. A demo that promotes your consulting work may count as commercial, which means a paid plan. Which do you want?
2. **Limits and cap.** Are 15 per visitor, 100 per day and a $20 monthly Anthropic cap right?
3. **Sorting engine.** The plan uses only Claude on the public demo. Do you want Jev online instead? That adds a step to check its answers.

## Plan check

A fresh reviewer raised 10 points. None dismissed.

1. Online counter untested before merge: test counter now created before step 3; "online" defined.
2. Refused messages using up the total: visitor count checked first; check added.
3. Counting rules missing: atomic count, day boundary, header, bad setting, separate unavailable message.
4. Cap smaller than limits: limits lowered, cap raised, arithmetic and cap behaviour stated.
5. First-message timeout: time limit raised, idle first-message check added.
6. Outcomes not logged: outcome line added.
7. Setup text visible to visitors: hidden in production.
8. Page scrolling on phones: chat box scrolls alone; checks added.
9. Jev answers unvalidated: Jev left off online.
10. Project-type text inside the file header: moved below it.
