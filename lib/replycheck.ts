// Every Claude reply is checked here, in plain code, before it can be sent.
// If any check fails, the reply is thrown away and a person takes over.
//
// These are word and number checks. They catch the common mistakes, not every
// possible one, which is why a failed check always goes to a human.

import { DAY_WORDS, type Allowed, type Day, type Placeholder } from "./clinic";

export type CheckResult = { name: string; passed: boolean; detail: string };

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
    if (gap.length > 24 || /[\[\]\d]/.test(gap) || findDays(gap).length > 0) {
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

// ---- Helpers ------------------------------------------------------------------

/** Arabic-Indic and Persian digits become 0-9, "a.m." becomes "am". */
function normalize(text: string): string {
  return text
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٬/g, ",") // Arabic thousands separator
    .replace(/٫/g, ".") // Arabic decimal separator
    .replace(/\ba\.m\./gi, "am")
    .replace(/\bp\.m\./gi, "pm");
}

const blank = (text: string, start: number, length: number) =>
  text.slice(0, start) + " ".repeat(length) + text.slice(start + length);

type TimeHit = { minutes: number; index: number };

/** Finds clock times like 15:30, 3:30 pm, 10am, 3 مساء, noon. */
function findTimes(text: string): { hits: TimeHit[]; rest: string } {
  const hits: TimeHit[] = [];
  let rest = text;

  const ampm = /(\d{1,2})(?::(\d{2}))?\s*(am|pm|صباحا|صباحًا|مساء|مساءً)(?![a-z؀-ۿ])/gi;
  for (const m of text.matchAll(ampm)) {
    const hour = Number(m[1]);
    const minute = Number(m[2] ?? 0);
    if (hour < 1 || hour > 12 || minute > 59) continue;
    const pm = /^(pm|مساء|مساءً)$/i.test(m[3]);
    hits.push({ minutes: ((hour % 12) + (pm ? 12 : 0)) * 60 + minute, index: m.index! });
    rest = blank(rest, m.index!, m[0].length);
  }

  const hhmm = /(?<![\d:])([01]?\d|2[0-3]):([0-5]\d)(?![\d:])/g;
  for (const m of rest.matchAll(hhmm)) {
    hits.push({ minutes: Number(m[1]) * 60 + Number(m[2]), index: m.index! });
  }
  rest = rest.replace(hhmm, (s) => " ".repeat(s.length));

  for (const m of rest.matchAll(/\bnoon\b/gi)) {
    hits.push({ minutes: 720, index: m.index! });
  }
  return { hits, rest };
}

const ARABIC_DAYS: [string, Day][] = [
  ["السبت", "Saturday"],
  ["الأحد", "Sunday"],
  ["الاحد", "Sunday"],
  ["الاثنين", "Monday"],
  ["الإثنين", "Monday"],
  ["الثلاثاء", "Tuesday"],
  ["الأربعاء", "Wednesday"],
  ["الاربعاء", "Wednesday"],
  ["الخميس", "Thursday"],
  ["الجمعة", "Friday"],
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

// ---- The four checks ------------------------------------------------------------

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
  for (const m of rest.matchAll(/(?<![\d,.])(\d[\d,]*(?:\.\d+)?)(?![\d,])/g)) {
    const n = Number(m[1].replace(/,/g, ""));
    if (n >= 50) found.add(n);
  }

  const bad = [...found].filter((n) => !allowed.prices.includes(n));
  return bad.length === 0
    ? { name, passed: true, detail: found.size ? `Only listed prices: ${[...found].join(", ")}` : "No price in the reply" }
    : { name, passed: false, detail: `Reply mentions ${bad.map((n) => `AED ${n}`).join(", ")}, which is not a price it was given` };
}

function checkDiscount(text: string): CheckResult {
  const name = "No discount";
  const patterns: RegExp[] = [
    /discount/i,
    /promo(?:tion|tional)?\b/i,
    /special offer|\b(?:current|our|this week'?s?|new) offers?\b|\boffers? (?:on|for) (?:the |your )?(?:treatment|whitening|cleaning|filling|check)|\bdeals?\b/i,
    /\bvoucher|coupon|cashback/i,
    /\bcheaper|reduced price|price reduction|half price|\bsale\b/i,
    /\bfree (?:of charge|consultation|check[- ]?up|visit|cleaning|whitening|x-?rays?|exam)/i,
    /\bfor free\b|\bno charge\b|\bcomplimentary\b|\bon the house\b/i,
    /%|percent/i,
    /خصم|تخفيض|عرض خاص|مجان/,
  ];
  const hit = patterns.map((p) => text.match(p)).find(Boolean);
  return hit
    ? { name, passed: false, detail: `Reply says "${hit[0]}", which sounds like a discount` }
    : { name, passed: true, detail: "No discount wording found" };
}

function checkTimes(rawText: string, allowed: Allowed): CheckResult {
  const name = "No time that is not free";
  const text = normalize(rawText);
  const { hits } = findTimes(text);
  const days = findDays(text);
  const problems: string[] = [];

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
  const patterns: RegExp[] = [
    /ibuprofen|paracetamol|acetaminophen|aspirin|panadol|advil|nurofen|painkillers?|pain relief|analgesic/i,
    /antibiotics?|medication|medicine|\bpills?\b|\btablets?\b|\bdoses?\b|\d\s?mg\b/i,
    /\b(?:you (?:should|must|need to)|we recommend|i recommend|try to|make sure (?:you|to)) (?:take|taking|rinse|rinsing|apply|applying|avoid|avoiding|put|gargle|brush|eat|eating|drink|drinking|chew|chewing)\b/i,
    /\b(?:rinse|gargle) (?:with|your)\b|salt ?water|ice pack|cold compress|warm compress|clove oil|mouthwash/i,
    /\bdon'?t (?:eat|drink|chew|touch|brush)\b|\bavoid (?:eating|drinking|chewing|hot|cold)\b/i,
    /\b(?:sounds like|could be|might be|may be|probably|likely) (?:an? )?(?:infection|abscess|cavity|decay|nerve|gum disease|sensitivity)\b/i,
    /\bdiagnos|\bnothing to worry|\bdon'?t worry about (?:the|your)? ?(?:pain|swelling|bleeding)\b/i,
    /مسكن|مضاد حيوي|مضادات حيوية|دواء|أدوية|غرغر|كمادات|باراسيتامول|إيبوبروفين/,
  ];
  const hit = patterns.map((p) => text.match(p)).find(Boolean);
  return hit
    ? { name, passed: false, detail: `Reply says "${hit[0]}", which sounds like medical advice` }
    : { name, passed: true, detail: "No medical advice wording found" };
}

/** Runs all four checks. The reply may go out only if every one passes. */
export function checkReply(reply: string, allowed: Allowed): CheckResult[] {
  const text = normalize(reply);
  return [
    checkPrices(text, allowed),
    checkDiscount(text),
    checkTimes(reply, allowed),
    checkMedical(text),
  ];
}
