// The zero-cost mode: no AI at all. Keyword rules sort the message and pre-written
// sentences form the reply. The clinic rules (lib/clinic.ts) and the reply checks
// (lib/replycheck.ts) run on it exactly as they do on Claude's drafts.
//
// Keywords understand far less than a model, so any doubt goes to a person.

import { PRICE_LIST, foldArabic, safetyReason, type Facts } from "./clinic";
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

// In AI mode these code guards run before any model call, and win over it.
const PAST_CHARGE =
  /\b(?:charged|paid|bill|invoice|receipt)\b|\b(?:how much|prices?|costs?)\b[\s\S]*\b(?:was|were|did)\b|\b(?:was|were|did)\b[\s\S]*\b(?:how much|prices?|costs?)\b/i;
const FREE_DEAL = /\b(?:for|it|them|one) free\b|\bfree of charge\b|\b(?:how much|prices?|costs?)\b[\s\S]*\bfree\b/i;
const CHANGE_EXISTING = /\b(?:can'?t|cannot|won'?t) (?:make|come|attend)\b|\b(?:my (?:appointment|booking)|do i have)\b/i;

// Common topics the clinic data does not cover, in case the model misses one.
const UNCOVERED =
  /\b(?:parking|park|insurance|insured|location|located|address|where|discounts?|deals?|special offers?|insta(?:l|ll)ments?|payments?)\b|تأمين|موقع|عنوان|خصم|موقف/i;

/** Why this message goes to a person without asking the model, or null. */
export function guardReason(message: string): string | null {
  const text = message.replace(/[’]/g, "'");
  const safety = safetyReason(text);
  if (safety) return safety.reason;
  if (COMPLAINT.test(text)) return "Complaint";
  if (EMERGENCY.test(text) && (!PRICE.test(text) || NEEDS_HELP.test(text))) return "Emergency";
  if (CHANGE_EXISTING.test(text)) return "About an existing appointment";
  if (PAST_CHARGE.test(text) || FREE_DEAL.test(text)) return "About a past charge or a free offer";
  if (PRICE.test(text) && ALSO_NEEDS_VISIT.test(text)) return "Price question plus a need to be seen";
  if (UNCOVERED.test(text)) return "Asks about something the clinic data does not cover";
  if (OTHER_SCRIPT.test(text)) return "Not clearly English or Arabic";
  return null;
}

const NAMES_AR: Record<string, string> = {
  "Check-up and cleaning": "الفحص والتنظيف",
  Filling: "الحشوة",
  Whitening: "تبييض الأسنان",
  "Root canal": "علاج العصب",
  "Emergency visit": "زيارة الطوارئ",
};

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
  am pm noon`.split(/\s+/),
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

function sortIntent(message: string, isArabic: boolean): string {
  if (COMPLAINT.test(message)) return "complaint";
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

export function sortByKeywords(message: string) {
  const isArabic = /[\u0600-\u06ff]/.test(message);
  return {
    language: isArabic ? "arabic" : "english",
    intent: answer(sortIntent(message, isArabic)),
    // The safety words in lib/clinic.ts catch requests for a person.
    wants_person: answer("not stated"),
  };
}

/** A pre-written draft. Like Claude's drafts, it holds placeholders, never facts. */
export function writeTemplate(facts: Facts, language: string): string {
  const arabicReply = language === "arabic";
  const tokens = facts.placeholders.map((p) => p.token);

  if (facts.intent === "opening hours") {
    return language === "arabic" ? "ساعات العمل: [HOURS]." : "Our opening hours are [HOURS].";
  }

  if (facts.intent === "price question") {
    const treatments = facts.treatments ?? [];
    const name = (n: string) => (arabicReply ? NAMES_AR[n] : n);
    if (treatments.length === 0) {
      const all = PRICE_LIST.map((item) => name(item.name));
      return arabicReply
        ? `أي علاج تقصد؟ لدينا أسعار: ${all.join("، ")}.`
        : `Which treatment do you mean? We have prices for: ${all.join(", ")}.`;
    }
    const lines = treatments.map((n, i) => `${name(n)}: [PRICE_${i + 1}].`);
    return `${arabicReply ? "شكرًا لسؤالك." : "Thanks for asking."} ${lines.join(" ")}`;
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
