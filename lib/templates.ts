// The zero-cost mode: no AI at all. Keyword rules sort the message and pre-written
// sentences form the reply. The clinic rules (lib/clinic.ts) and the reply checks
// (lib/replycheck.ts) run on it exactly as they do on Claude's drafts.
//
// Keywords understand far less than a model, so any doubt goes to a person.

import { DAYS, DAY_WORDS, PRICE_LIST, foldArabic, type Day, type Facts } from "./clinic";
import type { Answer } from "./jev";

const PRICE = /\b(?:how much|prices?|costs?|fees?)\b/i;
const HOURS = /\b(?:open|opening|close|closing|closed|hours|timings?)\b/i;
const BOOKING = /\b(?:book|booking|appointment|slot|available|come in|are you free)\b/i;
const COMPLAINT =
  /\b(?:complain\w*|unhappy|disappointed|terrible|awful|rude|worst|bad|waited|refund|overcharged|angry)\b/i;
const EMERGENCY = /\b(?:emergency|urgent)\b/i;
// With any of these, "emergency" means help is needed, not a price list question.
const NEEDS_HELP = /\b(?:urgent|need|today|tonight|now|tomorrow|i|i'm|me|my|come)\b/i;
// "How much was my cleaning?" is about a past charge; "free" next to a price asks for a deal.
const CHARGE_OR_DEAL = /\bfor free\b|\b(?:how much|prices?|costs?|fees?)\b[\s\S]*\b(?:my|free)\b|\b(?:my|free)\b[\s\S]*\b(?:how much|prices?|costs?|fees?)\b/i;
// Next to a price question, these mean the customer also wants to be seen soon.
const ALSO_NEEDS_VISIT = /\b(?:today|tonight|now|urgent|(?:see|visit) (?:a |the )?dentist)\b/i;
// A letter that is neither English nor Arabic would be skipped by the word check.
const OTHER_SCRIPT = /(?![a-z\u0621-\u064a])\p{L}/iu;
// A question about a booking that already exists is for a person.
const EXISTING = /\b(?:my (?:appointment|booking)|do i have)\b/i;

// Every word of an answerable message must be on this list (or be a number or time).
// A single unknown word ("insurance", "overcharged", "crown", "can't") means a person.
const KNOWN = new Set(
  `hi hello hey good morning afternoon evening dear thanks thank you please pls
  a an the is are am be it this that there then so and or of for to in on at by around
  i me my we our your u do does can could may would will like want need get have make see
  what whats what's when which how much many any some time times day days today tomorrow week next
  price prices cost costs fee fees aed dirhams
  open opening close closing closed hours timing timings clinic dental dentist
  book booking appointment slot available come visit free
  check checkup checkups check-up check-ups up cleaning cleanings clean scale polish polishing exam teeth tooth
  filling fillings cavity cavities whitening bleaching root canal canals root-canal emergency
  sat saturday sun sunday mon monday tue tues tuesday wed wednesday thu thur thurs thursday fri friday
  am pm noon operation procedure treatment session service yes ok okay`.split(/\s+/),
);

const arabicSet = (words: string) => new Set(foldArabic(words).split(/\s+/));
const KNOWN_AR = arabicSet(
  "مرحبا السلام عليكم هل متى ما هي هو كم ساعات ساعه العمل الدوام دوام مفتوح مفتوحين مفتوحه تفتح تفتحون تغلق تغلقون فاتحين انتم العياده عيادتكم يوم اليوم في من لو سمحت السبت الأحد الاثنين الثلاثاء الأربعاء الخميس الجمعه",
);
const HOURS_AR = /ساعات|دوام|مفتوح|تفتح|تغلق|فاتحين/;

/** Words of the message that the demo does not recognise. */
function unknownWords(message: string): string[] {
  return foldArabic(message.toLowerCase().replace(/[’]/g, "'"))
    .replace(/\b\d{1,2}(?::\d{2})?\s*(?:am|pm)?\b/g, " ")
    .split(/[^a-z0-9\u0621-\u064a'-]+/)
    .map((w) => w.replace(/^['-]+|['-]+$/g, ""))
    .filter((w) => w && !KNOWN.has(w) && !KNOWN_AR.has(w));
}

/** A guard that must send the message to a person, even as an answer to a question. */
function guarded(message: string): boolean {
  return (
    COMPLAINT.test(message) ||
    EMERGENCY.test(message) ||
    EXISTING.test(message) ||
    CHARGE_OR_DEAL.test(message) ||
    OTHER_SCRIPT.test(message) ||
    (PRICE.test(message) && ALSO_NEEDS_VISIT.test(message))
  );
}

function sortIntent(message: string, isArabic: boolean): string {
  if (COMPLAINT.test(message)) return "complaint";
  // Before the word list, so "I need urgent help" is not treated as merely unfamiliar.
  if (EMERGENCY.test(message) && (!PRICE.test(message) || NEEDS_HELP.test(message))) {
    return "emergency";
  }
  if (unknownWords(message).length > 0 || EXISTING.test(message)) return "other";
  if (CHARGE_OR_DEAL.test(message) || OTHER_SCRIPT.test(message)) return "other";
  // Only opening hours are answered in Arabic, and not when English is mixed in.
  if (isArabic) {
    return !/[a-z]/i.test(message) && HOURS_AR.test(foldArabic(message)) ? "opening hours" : "other";
  }
  if (EMERGENCY.test(message) && (!PRICE.test(message) || NEEDS_HELP.test(message))) {
    return "emergency";
  }
  if (PRICE.test(message) && ALSO_NEEDS_VISIT.test(message)) return "other";
  const matches = [
    PRICE.test(message) && "price question",
    HOURS.test(message) && "opening hours",
    BOOKING.test(message) && "booking",
  ].filter((m): m is string => Boolean(m));
  if (matches.length > 1) return "not sure"; // two questions at once
  return matches[0] ?? "other";
}

const answer = (label: string): Answer => ({
  label,
  bestGuess: label,
  confidence: label === "not sure" ? 0 : 1,
  notSure: label === "not sure",
});

/** What the assistant asked for last. The page sends it back with the next message. */
export type Pending = { kind: "price" } | { kind: "booking"; day?: Day; time?: number };

/** The page's value is not trusted: only a known kind, day and time of day get through. */
export function readPending(value: unknown): Pending | null {
  const v = value as { kind?: unknown; day?: unknown; time?: unknown } | null;
  if (v?.kind === "price") return { kind: "price" };
  if (v?.kind !== "booking") return null;
  const day = DAYS.find((d) => d === v.day);
  const time =
    typeof v.time === "number" && Number.isInteger(v.time) && v.time >= 0 && v.time < 1440
      ? v.time
      : undefined;
  return { kind: "booking", day, time };
}

const DAY_SAID = /\btoday\b|\btomorrow\b/i;
const TIME_SAID = /\d|\bnoon\b/i;

/** The message plus whatever the customer had already given, for the clinic rules to read. */
export function withPending(message: string, pending: Pending | null): string {
  if (pending?.kind !== "booking") return message;
  // A bare "12" answering "What time?" is read like "at 12" (1 to 8 as the afternoon).
  const bare = message.match(/^\s*(?:at\s*)?(\d{1,2})\s*(?:please|pls|thanks|thank you)?\s*[.!?]?\s*$/i);
  const parts = [bare ? `at ${bare[1]}` : message];
  const hasDay = DAY_SAID.test(message) || DAY_WORDS.some(([p]) => p.test(message));
  if (pending.day && !hasDay) parts.push(pending.day);
  if (pending.time !== undefined && !TIME_SAID.test(message)) {
    parts.push(`${Math.floor(pending.time / 60)}:${String(pending.time % 60).padStart(2, "0")}`);
  }
  return parts.join(" ");
}

/** A short answer such as "whitening" or "Thursday at 5pm" to the question just asked. */
function answersPending(message: string, pending: Pending): string | null {
  if (guarded(message) || unknownWords(message).length > 0) return null;
  if (pending.kind === "price") {
    // "Is whitening free?" asks for a deal, not the list price.
    if (/\b(?:free|discounts?|cheaper|offers?|deals?)\b/i.test(message)) return null;
    return PRICE_LIST.some((item) => item.keywords.test(message)) ? "price question" : null;
  }
  const dayOrTime =
    DAY_SAID.test(message) || TIME_SAID.test(message) || DAY_WORDS.some(([p]) => p.test(message));
  return dayOrTime ? "booking" : null;
}

export function sortByKeywords(message: string, pending: Pending | null = null) {
  const isArabic = /[\u0600-\u06ff]/.test(message);
  let intent = sortIntent(message, isArabic);
  if (intent === "other" && pending && !isArabic) {
    intent = answersPending(message, pending) ?? intent;
  }
  return {
    language: isArabic ? "arabic" : "english",
    intent: answer(intent),
    // The safety words in lib/clinic.ts catch requests for a person.
    wants_person: answer("not stated"),
  };
}

/** A pre-written draft. Like Claude's drafts, it holds placeholders, never facts. */
export function writeTemplate(facts: Facts, language: string): string {
  const tokens = facts.placeholders.map((p) => p.token);

  if (facts.intent === "opening hours") {
    return language === "arabic" ? "ساعات العمل: [HOURS]." : "Our opening hours are [HOURS].";
  }

  if (facts.ask === "treatment") {
    const names = PRICE_LIST.map((item) => item.name).join(", ");
    return `Which treatment do you mean? We have prices for: ${names}.`;
  }
  if (facts.ask === "day") return "Which day would you like?";
  if (facts.ask === "time") return "What time would you like?";
  if (facts.ask === "day and time") return "Which day and time would you like?";

  if (facts.intent === "price question") {
    const lines = (facts.treatments ?? []).map((name, i) => `${name}: [PRICE_${i + 1}].`);
    return `Thanks for asking. ${lines.join(" ")}`;
  }

  const slots = [1, 2]
    .filter((n) => tokens.includes(`SLOT_${n}_DAY`))
    .map((n) => `[SLOT_${n}_DAY] at [SLOT_${n}_TIME]`);
  const noBooking = "I can't book it here, but our team can.";
  if (facts.booking?.requestedTimeIsFree) return `Good news, ${slots[0]} is free. ${noBooking}`;
  const why = facts.booking?.clinicOpenThen
    ? "Sorry, that time is not free."
    : "Sorry, we are closed then. Our hours that day: [HOURS_THAT_DAY].";
  return `${why} The nearest free times are ${slots.join(" and ")}. ${noBooking}`;
}
