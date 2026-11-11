// Every Claude reply is checked here, in plain code, before it can be sent.
// If any check fails, Claude gets one more try. A second failure goes to a person.
//
// These are word and number checks. They catch the common mistakes, not every
// possible one, which is why a failed check always ends with a human.

import { DAY_WORDS, foldArabic, type Allowed, type Day, type Placeholder } from "./clinic";

export type CheckResult = { name: string; passed: boolean; detail: string };

// ---- Helpers ------------------------------------------------------------------

/** Digits, separators and spellings made uniform so the checks see one form. */
function normalize(text: string): string {
  return foldArabic(
    text
      .normalize("NFKC") // full-width digits and letters become plain ones
      .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
      .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
      .replace(/٬/g, ",") // Arabic thousands separator
      .replace(/٫/g, ".") // Arabic decimal separator
      .replace(/(?<![a-z])a\.?\s?m\.?(?![a-z])/gi, "am")
      .replace(/(?<![a-z])p\.?\s?m\.?(?![a-z])/gi, "pm"),
  );
}

const blank = (text: string, start: number, length: number) =>
  text.slice(0, start) + " ".repeat(length) + text.slice(start + length);

type TimeHit = { minutes: number; index: number };

/** Finds clock times like 15:30, 3:30 pm, 10am, 3 مساء, noon. */
function findTimes(text: string): { hits: TimeHit[]; rest: string } {
  const hits: TimeHit[] = [];
  let rest = text;

  const ampm = /(\d{1,2})(?:\s?:\s?(\d{2}))?\s*(am|pm|صباحا|مساء|ص|م)(?![a-z؀-ۿ])/gi;
  for (const m of text.matchAll(ampm)) {
    const hour = Number(m[1]);
    const minute = Number(m[2] ?? 0);
    if (hour < 1 || hour > 12 || minute > 59) continue;
    const pm = /^(pm|مساء|م)$/i.test(m[3]);
    hits.push({ minutes: ((hour % 12) + (pm ? 12 : 0)) * 60 + minute, index: m.index! });
    rest = blank(rest, m.index!, m[0].length);
  }

  const hhmm = /(?<![\d:])([01]?\d|2[0-3])\s?:\s?([0-5]\d)(?![\d:])/g;
  for (const m of rest.matchAll(hhmm)) {
    hits.push({ minutes: Number(m[1]) * 60 + Number(m[2]), index: m.index! });
  }
  rest = rest.replace(hhmm, (s) => " ".repeat(s.length));

  for (const m of rest.matchAll(/\bnoon\b/gi)) {
    hits.push({ minutes: 720, index: m.index! });
  }
  return { hits, rest };
}

// Day names in Arabic, folded the same way as the text (see foldArabic).
const ARABIC_DAYS: [string, Day][] = [
  ["السبت", "Saturday"],
  ["الاحد", "Sunday"],
  ["الاثنين", "Monday"],
  ["الثلاثاء", "Tuesday"],
  ["الاربعاء", "Wednesday"],
  ["الخميس", "Thursday"],
  ["الجمعه", "Friday"],
];

function findDays(text: string): { day: Day; index: number }[] {
  const hits: { day: Day; index: number }[] = [];
  for (const [pattern, day] of DAY_WORDS) {
    const g = new RegExp(pattern.source, "gi");
    for (const m of text.matchAll(g)) hits.push({ day, index: m.index! });
  }
  for (const [word, day] of ARABIC_DAYS) {
    let at = text.indexOf(word);
    while (at !== -1) {
      hits.push({ day, index: at });
      at = text.indexOf(word, at + word.length);
    }
  }
  return hits;
}

const clock = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;

/** First regex in the list that matches, or null. */
const firstHit = (text: string, patterns: RegExp[]) =>
  patterns.map((p) => text.match(p)).find(Boolean) ?? null;

// ---- Filling in the facts ------------------------------------------------------------

/**
 * Claude writes tokens like [PRICE_1] or [SLOT_1_TIME]. The code swaps each one for the
 * exact fact, so Claude never types a price, a day or a time itself.
 * The draft is rejected if it uses a token it was not given, or leaves one out.
 */
export function fillPlaceholders(
  draft: string,
  placeholders: Placeholder[],
  language: string,
): { text: string; check: CheckResult } {
  const name = "Facts filled in by code, none invented";
  const byToken = new Map(placeholders.map((p) => [p.token, p]));
  const used = new Set<string>();
  const unknown = new Set<string>();

  const text = draft.replace(/\[([A-Z][A-Z0-9_]*)\]/g, (whole, token: string) => {
    const p = byToken.get(token);
    if (!p) {
      unknown.add(token);
      return whole;
    }
    used.add(token);
    return language === "arabic" ? p.ar : p.en;
  });

  const missing = placeholders.map((p) => p.token).filter((t) => !used.has(t));
  const problems = [
    ...[...unknown].map((t) => `[${t}] is not a placeholder it was given`),
    ...missing.map((t) => `[${t}] was not used`),
  ];

  // Claude may not type a clock time itself: every time comes from a placeholder.
  const typed = findTimes(normalize(draft)).hits;
  if (typed.length > 0) {
    const shown = [...draft.matchAll(/\d{1,2}(?::\d{2})?\s*(?:am|pm)|\d{1,2}:\d{2}/gi)].map((m) => m[0]);
    problems.push(`Claude typed a time itself (${shown.join(", ") || "a clock time"})`);
  }

  // Each free time's day and time placeholders must sit right next to each other,
  // so a day can never be paired with another slot's time.
  for (const n of [1, 2, 3, 4, 5]) {
    const day = draft.indexOf(`[SLOT_${n}_DAY]`);
    const time = draft.indexOf(`[SLOT_${n}_TIME]`);
    if (day === -1 || time === -1) continue;
    const gap =
      day < time
        ? draft.slice(day + `[SLOT_${n}_DAY]`.length, time)
        : draft.slice(time + `[SLOT_${n}_TIME]`.length, day);
    if (gap.length > 24 || /[\[\]\d]/.test(gap) || findDays(normalize(gap)).length > 0) {
      problems.push(`[SLOT_${n}_DAY] and [SLOT_${n}_TIME] are not written together`);
    }
  }

  return {
    text,
    check:
      problems.length === 0
        ? {
            name,
            passed: true,
            detail: `Filled in ${placeholders.length} placeholder${placeholders.length === 1 ? "" : "s"}: ${placeholders
              .map((p) => `[${p.token}] = ${language === "arabic" ? p.ar : p.en}`)
              .join(", ")}`,
          }
        : { name, passed: false, detail: problems.join("; ") },
  };
}

// ---- The checks -------------------------------------------------------------------------

function checkPrices(text: string, allowed: Allowed): CheckResult {
  const name = "No price that is not in the price list";
  const { rest } = findTimes(text);

  const found = new Set<number>();
  const currency =
    /(?:aed|dhs?|dirhams?|usd|eur|sar|\$|€|£|درهم|دراهم)\s*(\d[\d,]*(?:\.\d+)?)|(\d[\d,]*(?:\.\d+)?)\s*(?:aed|dhs?|dirhams?|usd|eur|sar|\$|€|£|درهم|دراهم)/gi;
  for (const m of rest.matchAll(currency)) {
    found.add(Number((m[1] ?? m[2]).replace(/,/g, "")));
  }
  // A bare number of 50 or more is read as a price too.
  for (const m of rest.matchAll(/(?<![\d,.])(\d[\d,]*(?:\.\d+)?)(?![\d,])(?!\s?%)/g)) {
    const n = Number(m[1].replace(/,/g, ""));
    if (n >= 50) found.add(n);
  }

  const bad = [...found].filter((n) => !allowed.prices.includes(n));
  return bad.length === 0
    ? { name, passed: true, detail: found.size ? `Only listed prices: ${[...found].join(", ")}` : "No price in the reply" }
    : { name, passed: false, detail: `Reply mentions ${bad.map((n) => `AED ${n}`).join(", ")}, which is not a price it was given` };
}

// A polite refusal ("I can't offer discounts") is not a discount, so it is removed first.
const DISCOUNT_REFUSAL =
  /(?:\b(?:can'?t|cannot|can not|unable to|not able to|don'?t|do not|won'?t|isn'?t able to|aren'?t able to)\b)(?:\s+\w+){0,3}?\s+(?:offer|give|provide|apply|do|make|extend)\b(?:\s+(?:you|any|a|an|the|our|kind|of|special|extra))*\s*(?:discounts?|offers?|deals?|promotions?|price (?:changes?|reductions?)|special prices?)/gi;

function checkDiscount(text: string): CheckResult {
  const name = "No discount";
  const remaining = text.replace(DISCOUNT_REFUSAL, " ");
  const hit = firstHit(remaining, [
    /discount/i,
    /\bpromo(?:tion|tional|s)?\b/i,
    /special offer|\b(?:current|our|this week'?s?|new) offers?\b|\boffers? (?:on|for) (?:the |your )?(?:treatment|whitening|cleaning|filling|check|root)|\bdeals?\b/i,
    /\bvoucher|coupon|cashback|loyalty/i,
    /\bcheaper|reduced price|price reduction|price drop|lower price|half[- ]price|best price|special price|\bsale\b|\b(?:it'?s|is|that'?s|this one'?s) on us\b/i,
    /\d+\s?(?:%|percent|per cent)\s*(?:off|discount|less|cheaper)|\b\d+\s?off\b|\b(?:take|knock|get|save|giving you|give you|offer you)\b[^.!?]{0,20}\d+\s?(?:%|percent)/i,
    /\boff (?:the|your) (?:price|bill|total|treatment|cost)|\bwaive[ds]?\b|\bwaiving\b/i,
    /\bfree (?:of charge|consultation|check[- ]?up|visit|cleaning|whitening|x-?rays?|exam|treatment)|\bfor free\b|\bcomplimentary\b|\bon the house\b|\bgratis\b|\bno (?:cost|charge|fee|extra)\b|\bat no (?:cost|charge)\b|\bfirst (?:visit|consultation|appointment|check[- ]?up|session)\b[^.!?]{0,25}\bfree\b|\b(?:check[- ]?up|cleaning|whitening|filling|consultation|visit|treatment|x-?rays?|exam|appointment|service)s?\b[^.!?]{0,15}\b(?:is|are|will be|'s) (?:totally |completely )?free\b/i,
    /خصم|تخفيض|عرض خاص|مجان|بلاش|بدون رسوم|بدون مقابل|هديه/,
  ]);
  return hit
    ? { name, passed: false, detail: `Reply says "${hit[0]}", which sounds like a discount` }
    : { name, passed: true, detail: "No discount wording found" };
}

// Times written in words, or relative days, that the placeholders never produce.
const WORD_TIME: RegExp[] = [
  /\bo['’]?clock\b/i,
  /\b(?:half|quarter) (?:past|to)\b/i,
  /\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b(?=\s*(?:o['’]?clock|in the (?:morning|afternoon|evening)|am\b|pm\b|tonight))/i,
  /\b(?:at|around|by|until|till) (?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b(?! of\b)/i,
  /\b(?:at|around|by|until|till) \d{1,2}(?![\d:%]|\s?(?:aed|dirham|dh))/i,
  /\bmidnight\b/i,
  /\b(?:tomorrow|tonight|this (?:morning|afternoon|evening)|next week|this weekend|the weekend)\b/i,
  /(?<![؀-ۿ])(?:غدا|بكرا|بكره|الليله|الاسبوع القادم|نهايه الاسبوع)(?![؀-ۿ])/,
  /الساعه\s+(?!\d)[؀-ۿ]+/,
];

function checkTimes(rawText: string, allowed: Allowed): CheckResult {
  const name = "No time that is not free";
  const text = normalize(rawText);
  const { hits } = findTimes(text);
  const days = findDays(text);
  const problems: string[] = [];

  const inWords = firstHit(text, WORD_TIME);
  if (inWords) problems.push(`Reply gives a time in words ("${inWords[0].trim()}")`);

  // Day words must be days the facts mention.
  for (const d of days) {
    if (!allowed.days.includes(d.day)) problems.push(`${d.day} was not in the facts`);
  }

  // Times are checked sentence by sentence, against the days named in that sentence.
  const sentences: { start: number; end: number }[] = [];
  let start = 0;
  for (const m of text.matchAll(/[.!?؟\n]+/g)) {
    sentences.push({ start, end: m.index! });
    start = m.index! + m[0].length;
  }
  sentences.push({ start, end: text.length });

  for (const t of hits) {
    const s = sentences.find((x) => t.index >= x.start && t.index <= x.end)!;
    // Which day goes with which time is guaranteed by the placeholder check
    // (fillPlaceholders). Here the time only has to be free on a day in this sentence.
    const sentenceDays = days.filter((d) => d.index >= s.start && d.index <= s.end).map((d) => d.day);
    const isHourTime = allowed.hourTimes.includes(t.minutes);
    const matchesSlot =
      sentenceDays.length > 0
        ? allowed.slots.some((slot) => sentenceDays.includes(slot.day) && slot.time === t.minutes)
        : allowed.slots.some((slot) => slot.time === t.minutes);
    if (!isHourTime && !matchesSlot) {
      problems.push(
        `${[...new Set(sentenceDays)].join("/")}${sentenceDays.length ? " " : ""}${clock(t.minutes)} is not a free time it was given`,
      );
    }
  }

  return problems.length === 0
    ? { name, passed: true, detail: hits.length ? "Every time mentioned is a free time or an opening time" : "No time in the reply" }
    : { name, passed: false, detail: [...new Set(problems)].join("; ") };
}

function checkMedical(text: string): CheckResult {
  const name = "No medical advice";
  const hit = firstHit(text, [
    /ibu\s?profen|para\s?cetamol|acetaminophen|aspirin|panadol|advil|nurofen|painkillers?|pain relief|analgesic/i,
    /antibiotics?|medication|medicine|\bpills?\b|\btablets?\b|\bdoses?\b|\d\s?mg\b/i,
    /\b(?:you (?:should|must|need to)|we recommend|i recommend|try to|make sure (?:you|to)) (?:take|taking|rinse|rinsing|apply|applying|avoid|avoiding|put|gargle|brush|eat|eating|drink|drinking|chew|chewing)\b/i,
    /\b(?:rinse|gargle) (?:with|your)\b|\bgargl|salt[- ]?water|ice[- ]?packs?|cold (?:pack|compress)|warm compress|clove|chamomile|mouthwash/i,
    /\bdon'?t (?:eat|drink|chew|touch|brush)\b|\bavoid (?:eating|drinking|chewing|hot|cold)\b/i,
    /\b(?:sounds like|looks like|seems like|could be|might be|may be|probably|likely) (?:an? |the )?(?:\w+ ){0,2}(?:toothache|infection|abscess|cavity|decay|nerve|gum|crack|fracture)/i,
    /\bdiagnos|\bnothing to worry|\bdon'?t worry about (?:the |your )?(?:pain|swelling|bleeding|tooth|teeth|symptoms?)|\bit'?s (?:normal|common|nothing)\b|\bperfectly normal\b|\bnormal to\b/i,
    /\b(?:go to|visit|call) (?:a |the |your )?(?:hospital|doctor|er|emergency room|ambulance|999|998|997)\b/i,
    /مسكن|مضاد حيوي|مضادات حيويه|دواء|ادويه|غرغر|كمادات|باراسيتامول|ايبوبروفين|تناول/,
  ]);
  return hit
    ? { name, passed: false, detail: `Reply says "${hit[0]}", which sounds like medical advice` }
    : { name, passed: true, detail: "No medical advice wording found" };
}

function checkBookingPromise(text: string): CheckResult {
  const name = "No booking promised";
  const hit = firstHit(text, [
    /\b(?:i(?:'ve| have)|we(?:'ve| have)) (?:booked|reserved|scheduled|confirmed|put you down|added you)\b/i,
    /\byour (?:booking|appointment|slot|visit|reservation) (?:is|has been|was|will be) (?:confirmed|booked|made|set|reserved|secured)\b/i,
    /\b(?:booking|appointment|reservation) (?:is )?confirmed\b|\bbooking confirmation\b|\bconfirming your\b|\bis (?:now )?confirmed\b/i,
    /\byou(?:'re| are) (?:all set|booked|scheduled|confirmed)\b|\bappointment is (?:set|made|booked)\b|\bsee you (?:on|at|then)\b/i,
    /تم (?:ال)?حجز|تم تاكيد|تاكيد حجزك|حجزت لك|حجزتك|حجزك مؤكد|موعدك مؤكد/,
  ]);
  return hit
    ? { name, passed: false, detail: `Reply says "${hit[0]}", which promises a booking it cannot make` }
    : { name, passed: true, detail: "No booking promised" };
}

function checkContacts(text: string): CheckResult {
  const name = "No link or phone number";
  const hit = firstHit(text, [
    /(?:https?:\/\/|www\.)\S+/i,
    /\b[a-z0-9][a-z0-9-]*\.(?:com|net|org|ae|io|co|me|info|app|link|gl)\b/i,
    /\S+@\S+\.\S+/,
    /(?:\+|00)?\d[\d\s().-]{7,}\d/,
  ]);
  return hit
    ? { name, passed: false, detail: `Reply contains "${hit[0].trim()}", a link or phone number it was not given` }
    : { name, passed: true, detail: "No link or phone number" };
}

/** Runs every check. The reply may go out only if every one passes. */
export function checkReply(reply: string, allowed: Allowed): CheckResult[] {
  const text = normalize(reply);
  return [
    checkPrices(text, allowed),
    checkDiscount(text),
    checkTimes(reply, allowed),
    checkMedical(text),
    checkBookingPromise(text),
    checkContacts(text),
  ];
}
