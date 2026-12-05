# Public demo link (zero cost)

## Goal

Anyone with the link can open the Liwan Dental chat on a phone or a computer, ask questions and see how the agent decided. It costs nothing to run: no AI calls, no paid service.

This replaces the earlier live-AI plan, which the owner rejected because it cost money.

## Feature

No feature list exists. Done check: on a phone that is not the owner's, open the public link, ask "How much is whitening?", and get a reply with AED 1,200 and a panel showing no AI was used.

## Steps

1. **No-AI reply mode.** New `lib/templates.ts`: keyword rules sort the message and pre-written English sentences (with the same placeholders) form the reply. The clinic rules, placeholder filling and reply checks run unchanged. This mode is the default. Claude and Jev are used only when `AI_MODE=live` is set. Answer only when every word of the message is on a known list; any other word, a complaint, two topics at once, or Arabic other than opening hours is handed over. Arabic hours get an Arabic sentence. In this mode the panel shows no confidence scores, model names or AI costs. One log line per message: mode, outcome, checks, no message text. Check: with no keys, price, hours and booking questions are answered; symptoms, complaints and unknown topics are handed over.
2. **Open on the chat, fit a phone, say it is a demo.** `/` redirects to `/phone`. On narrow screens the chat comes first and the panels sit below; only the chat box scrolls itself. A notice says: demo with made-up data, no live AI, what it can answer, do not type real details. Check: at 375px nothing is cut off and the notice is visible.
3. **Update the words.** README, `.env.example`, page description. Check: `npm run typecheck`, `npm run lint`, `npm run build` pass.
4. **Review and merge.** /codex-review, /pr, the owner says "merge".
5. **Go online.** The owner signs up to Netlify's free plan and connects the GitHub project. No keys and no settings are entered. Confirm the current free terms first; stop if a card or payment is asked for.
6. **Check the live link on a real phone, then add it to the README** (a second small pull request): whitening gets AED 1,200, notice visible, typing does not zoom, Send reachable with the keyboard open. If Netlify asks for payment or cannot run this Next.js version, stop and ask the owner.

## Files

`lib/templates.ts` (new), `lib/clinic.ts` (panel wording only), `app/api/whatsapp/route.ts`, `app/phone/page.tsx`, `next.config.ts`, `app/layout.tsx`, `.env.example`, `README.md`, `CLAUDE.md`.

## AI parts

None online. The existing Claude and Jev path stays for the owner's own computer, unchanged, behind `AI_MODE=live`. Cost per public message: zero.

## Sending and data

- Nothing goes to WhatsApp, Anthropic or TypeSafe in the default mode.
- A reply goes out only when every existing check passes; everything else gets the holding reply and goes to the on-screen receptionist list.
- Logs hold mode, outcome, check names and hand-over reason. No message text.
- No secrets online. `AI_MODE=live` must never be set on the public site: it has no usage limits.
- No WhatsApp request signing; required before connecting real WhatsApp.

## Checks

| Check | Expected |
| --- | --- |
| `npm run typecheck`, `npm run lint`, `npm run build` | All pass |
| Open `/` | Lands on the chat |
| "How much is whitening?" | AED 1,200 |
| "What are your opening hours?" | The hours |
| "Can I book Thursday at 5pm?" | Two nearest free times |
| "My tooth is bleeding", "Do you take insurance?", "How much is whitening and when are you open?" | Handed to a person |
| "I was overcharged, how much is whitening?", "My crown fell out, can I come Thursday at 5pm?", "I can't make my appointment Thursday at 5pm" | Handed to a person |
| Cancel, ask for a person, unlisted treatment, booking without a time | Handed to a person |
| Free slot (Thursday 12pm), closed time (Friday 10am) | Correct reply |
| Arabic hours; Arabic price; mixed Arabic and English | Arabic hours; handed over; handed over |
| 375px wide | Chat usable, notice visible, panels below |

## What could break

- Keyword rules understand far fewer phrasings than AI. A wrong match could answer the wrong question, so doubt hands over.
- The phone layout could disturb the desktop view.
- Netlify's free terms and its support for this Next.js version are not verified until step 5. A free site pauses if it uses up the monthly allowance.

## Not doing

Live AI online, usage limits, Upstash, Vercel, real WhatsApp, database, logins, new topics, suggested-question buttons, Arabic price or booking answers.

## Questions

None. The owner chose the zero-cost version.

## Plan check

Six points, none dismissed: known-word list instead of topic keywords (1), AI wording removed from the panel (2), Arabic stated and checked (3), more checks (4), a stop rule for Netlify and real-phone checks (5, 6). Netlify is checked by search now and for real at step 5.

## Verification (2026-11-29, production build on this computer, no keys set by the test)

- `typecheck`, `lint`, `build`: pass.
- `/` redirects to `/phone`: pass.
- 23 sample messages: whitening AED 1,200, cleaning AED 350, hours (English and Arabic), free slot, taken slot, closed time answered; symptom, insurance, two topics, overcharged, crown, can't make it, cancel, ask for a person, unlisted treatment, no time, existing appointment, Arabic price, "Is whitening free?" and mixed Arabic/English (after a fix) handed over.
- No panel line in these runs names Claude, Jev or confidence. Outcome log lines hold no message text.
- 375px and 1280px in the built-in browser: notice, chat and panels fit.
- Not checked: a real phone with keyboard open, answering as receptionist on a phone, Netlify itself, the `AI_MODE=live` path.

## Codex review

### Round 1: FINDINGS(9)

1. Live AI reachable online with no limits: Fixed (never runs in a production build).
2. Urgent request answered with a price: Fixed.
3. Two booking options mixed up: Fixed.
4. Live mode could pass an unsupported promise: Dismissed for this release; live AI cannot run in a published build. Fix before live AI goes public.
5. Live mode ignores doubt on "wants a person": Dismissed, same condition as 4.
6. Jev answers not schema-checked: Dismissed, same condition as 4.
7. Request size and shape checks: Dismissed for the demo. Fix before real WhatsApp.
8. Log missed clinic checks: Fixed.
9. Panel repeats the message and a made-up number: Dismissed; showing the steps is the demo, and logs hold no message text.

### Round 2: FINDINGS(8)

- Past charge or request for a deal answered with a price (2): Fixed.
- Impossible time such as 12:99 read as 12:00 (3): Fixed.
- Repeats of dismissed points: 1 (local development only), 4, 5, 6, 7 (as 6 and 7).
- 8, log wording and results: Dismissed; decision and check names are enough for a demo.

### Round 3 (last): FINDINGS(9)

- Urgent request or another script beside a price question still got the price (1): Fixed.
- "5 in the morning" read as 17:00 (2): Fixed.
- The round 3 fixes were checked with sample messages only; no fourth review.
- Repeats of dismissed points: 3 (local development only), 4, 5 (as round 1 #4), 6, 7, 8, 9.

After the review fixes (same day): `typecheck`, `lint`, `build` pass; the sample set, extended with each reported message, answers or hands over as expected. Setting `AI_MODE=live` on a production build was ignored. The browser screenshots predate the review fixes, which did not touch the page.

## Ideas for later

- Before live AI or real WhatsApp goes public: signature check, usage limits, request shape and size checks, schema check for Jev, stricter reply wording, doubt about "wants a person".

## Follow-up fix: ask for missing details (2026-12-05)

"how much?" and "booking time?" now ask for the treatment, day or time; a short answer is understood; "operation" and similar words are known; every hand-over says nobody is notified in the demo.

### Codex review, round 1: FINDINGS(7)

1. Follow-up overriding a safety guard: Fixed.
2. Hand-overs promising a receptionist; "I need urgent help" not urgent: Fixed.
3. Bare "12" asked again forever: Fixed.
4. Faked follow-up state: Dismissed; reveals only made-up prices.
5. Log lacks check results: Dismissed; enough for a demo.
6. Malformed request causes an error: Dismissed; the page never sends one.
7. Unsigned endpoint: Dismissed; no live AI or keys on the public site.

### Codex review, round 2: FINDINGS(4)

1. "Is whitening free?" after "how much?" gave the price: Fixed.
2. Unsigned endpoint: Dismissed, as round 1 #7.
3. "12 please" asked again: Fixed.
4. Log lacks check results: Dismissed, as round 1 #5.

Checked with 28 conversations on a production build; the round 2 fixes were not reviewed again.
