// The clinic's rules, as plain code. No prompt decides anything here.
// Jev sorts the message; this file checks the facts and decides what happens.
// When the message can be answered, it returns the facts Claude may use.

import type { Answer } from "./jev";

// ---- Clinic data ------------------------------------------------------------

export const CLINIC_TIME_ZONE = "Asia/Dubai";

// Week order used everywhere: the clinic's week starts on Saturday.
export const DAYS = [
  "Saturday",
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
] as const;
export type Day = (typeof DAYS)[number];

const hm = (h: number, m = 0) => h * 60 + m;

// Minutes after midnight.
export const OPENING_HOURS: Record<Day, { open: number; close: number }> = {
  Saturday: { open: hm(9), close: hm(21) },
  Sunday: { open: hm(9), close: hm(21) },
  Monday: { open: hm(9), close: hm(21) },
  Tuesday: { open: hm(9), close: hm(21) },
  Wednesday: { open: hm(9), close: hm(21) },
  Thursday: { open: hm(9), close: hm(21) },
  Friday: { open: hm(16), close: hm(21) },
};

type PriceItem = {
  name: string;
  /** Words that mean this treatment when they appear in a message. */
  keywords: RegExp;
  aed: number;
  from?: boolean; // "from AED ..."
};

export const PRICE_LIST: PriceItem[] = [
  {
    name: "Check-up and cleaning",
    keywords: /\b(check[- ]?ups?|checkups?|cleanings?|scale and polish|polish(?:ing)?|dental exam)\b/i,
    aed: 350,
  },
  { name: "Filling", keywords: /\b(fillings?|cavit(?:y|ies))\b/i, aed: 450, from: true },
  { name: "Whitening", keywords: /\b(whitening|bleaching)\b/i, aed: 1200 },
  { name: "Root canal", keywords: /\broot[- ]?canals?\b/i, aed: 2500, from: true },
  { name: "Emergency visit", keywords: /\bemergency (visit|appointment)\b/i, aed: 300 },
];

export type Slot = { day: Day; time: number };

// This week's free slots (made up for now; a real calendar comes later).
export const FREE_SLOTS: Slot[] = [
  { day: "Saturday", time: hm(10) },
  { day: "Saturday", time: hm(15, 30) },
  { day: "Sunday", time: hm(11) },
  { day: "Monday", time: hm(9, 30) },
  { day: "Monday", time: hm(17) },
  { day: "Tuesday", time: hm(14) },
  { day: "Wednesday", time: hm(10, 30) },
  { day: "Wednesday", time: hm(19) },
  { day: "Thursday", time: hm(12) },
  { day: "Friday", time: hm(17, 30) },
];

// ---- Formatting ---------------------------------------------------------------

const clock = (minutes: number) =>
  `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
const slotText = (s: Slot) => `${s.day} ${clock(s.time)}`;
const aedText = (n: number) => `AED ${n.toLocaleString("en-US")}`;

export const HOURS_TEXT =
  `Saturday to Thursday ${clock(hm(9))} to ${clock(hm(21))}, ` +
  `Friday ${clock(hm(16))} to ${clock(hm(21))}`;

// ---- Result shape ---------------------------------------------------------------

export type Check = {
  label: string;
  detail: string;
  /** "flag" marks the step where the message goes to a person. */
  tone?: "flag";
};

/**
 * A fact that the code, not Claude, types into the reply.
 * Claude writes the token in square brackets, for example [PRICE_1].
 */
export type Placeholder = {
  token: string;
  /** What it becomes in an English reply. */
  en: string;
  /** What it becomes in an Arabic reply. */
  ar: string;
  /** Plain words for Claude about what it is. */
  meaning: string;
};

/** The only facts Claude may use when it writes the reply. */
export type Facts = {
  intent: "price question" | "booking" | "opening hours";
  /** Treatment names, in the same order as the PRICE placeholders. */
  treatments?: string[];
  booking?: {
    requestedDay: string;
    clinicOpenThen: boolean;
    requestedTimeIsFree: boolean;
  };
  /** Prices, days, times and hours are only ever typed by the code, through these. */
  placeholders: Placeholder[];
};

const ARABIC_DAYS: Record<Day, string> = {
  Saturday: "السبت",
  Sunday: "الأحد",
  Monday: "الاثنين",
  Tuesday: "الثلاثاء",
  Wednesday: "الأربعاء",
  Thursday: "الخميس",
  Friday: "الجمعة",
};

export const HOURS_TEXT_AR =
  `من السبت إلى الخميس من ${clock(hm(9))} إلى ${clock(hm(21))}، ` +
  `ويوم الجمعة من ${clock(hm(16))} إلى ${clock(hm(21))}`;

function slotPlaceholders(n: number, slot: Slot): Placeholder[] {
  return [
    {
      token: `SLOT_${n}_DAY`,
      en: slot.day,
      ar: ARABIC_DAYS[slot.day],
      meaning: `the day of free time ${n} (${slot.day})`,
    },
    {
      token: `SLOT_${n}_TIME`,
      en: clock(slot.time),
      ar: clock(slot.time),
      meaning: `the time of free time ${n} (${clock(slot.time)})`,
    },
  ];
}

/** What the reply checker lets through. Never sent to Claude. */
export type Allowed = {
  prices: number[];
  /** Day and time pairs the reply may mention. */
  slots: Slot[];
  /** Times the reply may mention on any day (opening and closing times). */
  hourTimes: number[];
  days: Day[];
};

export type Decision = {
  checks: Check[];
  flagged: boolean;
  /** Why the message goes to a person. */
  reason?: string;
  facts?: Facts;
  allowed?: Allowed;
};

function flag(checks: Check[], reason: string): Decision {
  checks.push({ label: "Result: flagged for a person", detail: reason, tone: "flag" });
  return { checks, flagged: true, reason };
}

// ---- Reading the message (plain code, no AI) ---------------------------------------

export const DAY_WORDS: [RegExp, Day][] = [
  [/\bsat(?:urday)?\b/i, "Saturday"],
  [/\bsun(?:day)?\b/i, "Sunday"],
  [/\bmon(?:day)?\b/i, "Monday"],
  [/\btue(?:s|sday)?\b/i, "Tuesday"],
  [/\bwed(?:nesday)?\b/i, "Wednesday"],
  [/\bthu(?:rs|rsday)?\b/i, "Thursday"],
  [/\bfri(?:day)?\b/i, "Friday"],
];

function dayInClinicZone(date: Date): Day {
  const name = new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    timeZone: CLINIC_TIME_ZONE,
  }).format(date);
  return name as Day;
}

function findDay(text: string, now: Date): { day: Day; how: string } | null {
  for (const [pattern, day] of DAY_WORDS) {
    if (pattern.test(text)) return { day, how: `"${day}"` };
  }
  if (/\btoday\b/i.test(text)) return { day: dayInClinicZone(now), how: `"today"` };
  if (/\btomorrow\b/i.test(text)) {
    const next = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    return { day: dayInClinicZone(next), how: `"tomorrow"` };
  }
  return null;
}

function findTime(text: string): { time: number; how: string } | null {
  let m = text.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i);
  if (m) {
    const hour = Number(m[1]);
    const minute = Number(m[2] ?? 0);
    if (hour >= 1 && hour <= 12 && minute < 60) {
      const pm = m[3].toLowerCase() === "pm";
      return { time: hm((hour % 12) + (pm ? 12 : 0), minute), how: `"${m[0].trim()}"` };
    }
  }
  m = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  if (m) return { time: hm(Number(m[1]), Number(m[2])), how: `"${m[0]}"` };
  if (/\bnoon\b/i.test(text)) return { time: hm(12), how: `"noon"` };
  // "at 5": a bare hour. 1 to 8 is read as the afternoon, since the clinic is closed then.
  m = text.match(/\b(?:at|around|@)\s*(\d{1,2})\b/i);
  if (m) {
    const hour = Number(m[1]);
    if (hour >= 1 && hour <= 23) {
      return {
        time: hm(hour >= 1 && hour <= 8 ? hour + 12 : hour),
        how: `"${m[0]}" (1 to 8 read as afternoon)`,
      };
    }
  }
  return null;
}

const weekMinute = (s: Slot) => DAYS.indexOf(s.day) * 1440 + s.time;

function nearestFree(wanted: Slot, count: number): Slot[] {
  const target = weekMinute(wanted);
  return [...FREE_SLOTS]
    .sort(
      (a, b) =>
        Math.abs(weekMinute(a) - target) - Math.abs(weekMinute(b) - target) ||
        weekMinute(a) - weekMinute(b),
    )
    .slice(0, count)
    .sort((a, b) => weekMinute(a) - weekMinute(b));
}

// ---- The rules ----------------------------------------------------------------------

export function decide(
  message: string,
  answers: { intent: Answer; wants_person: Answer },
  now: Date = new Date(),
): Decision {
  const checks: Check[] = [];
  const intent = answers.intent;

  checks.push({
    label: "Check: does this need a person?",
    detail: `intent "${intent.label}", wants a person "${answers.wants_person.label}"`,
  });

  if (intent.notSure) return flag(checks, "Intent is not sure");
  if (intent.bestGuess === "emergency") return flag(checks, "Emergency");
  if (intent.bestGuess === "complaint") return flag(checks, "Complaint");
  if (answers.wants_person.label === "yes") {
    return flag(checks, "The customer asked for a person");
  }

  if (intent.bestGuess === "opening hours") {
    checks.push({ label: "Check: opening hours", detail: HOURS_TEXT });
    checks.push({ label: "Result: can answer from the hours", detail: "Claude writes the reply" });
    return {
      checks,
      flagged: false,
      facts: {
        intent: "opening hours",
        placeholders: [
          {
            token: "HOURS",
            en: HOURS_TEXT,
            ar: HOURS_TEXT_AR,
            meaning: "the clinic's opening hours, all days",
          },
        ],
      },
      allowed: {
        prices: [],
        slots: [],
        hourTimes: [hm(9), hm(16), hm(21)],
        days: [...DAYS],
      },
    };
  }

  if (intent.bestGuess === "price question") {
    const found = PRICE_LIST.filter((item) => item.keywords.test(message));
    if (found.length === 0) {
      checks.push({
        label: "Check: treatment on the price list",
        detail: "No treatment from the price list found in the message",
      });
      return flag(checks, "Treatment is not on the price list");
    }
    const prices = found.map((item) => ({
      treatment: item.name,
      price: `${item.from ? "from " : ""}${aedText(item.aed)}`,
    }));
    checks.push({
      label: "Check: treatment on the price list",
      detail: `Found ${prices.map((p) => `${p.treatment}: ${p.price}`).join("; ")}`,
    });
    checks.push({ label: "Result: can answer from the price list", detail: "Claude writes the reply" });
    return {
      checks,
      flagged: false,
      facts: {
        intent: "price question",
        treatments: found.map((i) => i.name),
        placeholders: found.map((item, i) => ({
          token: `PRICE_${i + 1}`,
          en: `${item.from ? "from " : ""}${aedText(item.aed)}`,
          ar: `${item.from ? "ابتداءً من " : ""}${item.aed.toLocaleString("en-US")} درهم`,
          meaning: `the price of ${item.name}`,
        })),
      },
      allowed: { prices: found.map((i) => i.aed), slots: [], hourTimes: [], days: [] },
    };
  }

  if (intent.bestGuess === "booking") {
    const day = findDay(message, now);
    const time = findTime(message);
    if (!day || !time) {
      checks.push({
        label: "Check: requested time",
        detail: `Could not find ${!day && !time ? "a day or a time" : !day ? "a day" : "a time"} in the message`,
      });
      return flag(checks, "No clear day and time to check");
    }
    const wanted: Slot = { day: day.day, time: time.time };
    checks.push({
      label: "Check: requested time",
      detail: `${slotText(wanted)} (day from ${day.how}, time from ${time.how})`,
    });

    const hours = OPENING_HOURS[wanted.day];
    const open = wanted.time >= hours.open && wanted.time < hours.close;
    checks.push({
      label: "Check: clinic open then?",
      detail: open
        ? `Yes, ${wanted.day} ${clock(hours.open)} to ${clock(hours.close)}`
        : `No, ${wanted.day} ${clock(hours.open)} to ${clock(hours.close)}`,
    });

    const free = open
      ? FREE_SLOTS.some((s) => s.day === wanted.day && s.time === wanted.time)
      : false;
    checks.push({
      label: "Check: free slot",
      detail: free ? `${slotText(wanted)} is free` : open ? `${slotText(wanted)} is taken` : "Not a slot (closed)",
    });

    let offered: Slot[];
    if (free) {
      offered = [wanted];
      checks.push({ label: "Result: slot is free", detail: "Claude writes the reply" });
    } else {
      offered = nearestFree(wanted, 2);
      checks.push({
        label: "Check: two nearest free slots",
        detail: offered.map(slotText).join(" and "),
      });
      checks.push({ label: "Result: offer the nearest free slots", detail: "Claude writes the reply" });
    }

    return {
      checks,
      flagged: false,
      facts: {
        intent: "booking",
        booking: {
          requestedDay: wanted.day,
          clinicOpenThen: open,
          requestedTimeIsFree: free,
        },
        placeholders: [
          // The requested time itself is never given when it is taken or closed,
          // so Claude cannot repeat it. It can only say "that time".
          ...offered.flatMap((slot, i) => slotPlaceholders(i + 1, slot)),
          ...(open
            ? []
            : [
                {
                  token: "HOURS_THAT_DAY",
                  en: `${wanted.day} ${clock(hours.open)} to ${clock(hours.close)}`,
                  ar: `${ARABIC_DAYS[wanted.day]} من ${clock(hours.open)} إلى ${clock(hours.close)}`,
                  meaning: `the clinic's opening hours on ${wanted.day}`,
                },
              ]),
        ],
      },
      allowed: {
        prices: [],
        slots: offered,
        // Opening times may be mentioned when the clinic is closed at the requested time.
        hourTimes: open ? [] : [hours.open, hours.close],
        days: [...new Set([wanted.day, ...offered.map((s) => s.day)])],
      },
    };
  }

  return flag(checks, `Nothing in the rules covers "${intent.bestGuess}"`);
}
