// The agent's front door. Receives WhatsApp Cloud API webhook payloads.
//
// 1. The message is sorted: by keywords (lib/templates.ts); by Claude through Netlify's
//    AI Gateway when AI_MODE=gateway (lib/understand.ts); or by Jev when AI_MODE=live.
// 2. The clinic rules check the facts (lib/clinic.ts).
// 3. A reply is written from those facts only: a pre-written sentence, or Claude when live.
// 4. Code checks the reply (lib/replycheck.ts). Only a reply that passes is sent.
//    Anything else gets a holding reply and goes to a person.
//
// Every step is returned so the panel can show it.

import { PRICE_LIST, decide } from "@/lib/clinic";
import {
  ANSWER_ROWS,
  ClassifyError,
  JEV_MIN_CONFIDENCE,
  classifyMessage,
} from "@/lib/jev";
import { type RetryNote, ReplyError, holdingReply, usageOf, writeReply } from "@/lib/reply";
import { checkReply, fillPlaceholders } from "@/lib/replycheck";
import { guardReason, sortByKeywords, writeTemplate } from "@/lib/templates";
import { UNDERSTAND_MODEL, gatewaySettings, understand } from "@/lib/understand";

type Step = { label: string; detail: string; tone?: "flag" };

type IncomingText = {
  from: string;
  id: string;
  timestamp: string;
  type?: string;
  text?: { body?: string };
};

type WebhookPayload = {
  /** Sent by the demo page only: the treatment just discussed, for follow-up questions. */
  topic?: unknown;
  entry?: {
    changes?: { value?: { messages?: IncomingText[]; statuses?: unknown[] } }[];
  }[];
};

const money = (n: number) => `$${n.toFixed(7)}`;

// Claude writes the reply at most this many times (one try, one rewrite).
const MAX_TRIES = 2;

// Size limits, so one huge request cannot run up the model bill.
const MAX_BODY_CHARS = 20_000; // the whole webhook
const MAX_MESSAGE_CHARS = 1_000; // one customer message

// One line per message: how it ended and which checks ran. Never any message text.
function logOutcome(mode: string, steps: Step[], handoverReason: string | null) {
  // Labels only: they are fixed wording. Step details can quote the message.
  const checks = steps.map((s) => s.label).filter((l) => /^(Check:|Result:|Reply check )/.test(l));
  console.log(
    `[outcome] mode=${mode} ` +
      `result=${handoverReason ? "handed over" : "reply sent"} ` +
      `reason=${JSON.stringify(handoverReason ?? "")} checks=${JSON.stringify(checks)}`,
  );
}

export async function POST(request: Request) {
  // Live AI costs money and has no usage limits: it must be switched on on purpose,
  // and it never runs in a published (production) build, whatever the settings say.
  const live = process.env.AI_MODE === "live" && process.env.NODE_ENV !== "production";
  const gateway = gatewaySettings();
  const mode = live ? "live" : gateway ? "gateway" : "templates";
  const steps: Step[] = [];

  const raw = await request.text();
  if (raw.length > MAX_BODY_CHARS) {
    return Response.json(
      {
        steps: [{ label: "Rejected", detail: `Body is longer than ${MAX_BODY_CHARS} characters` }],
        reply: null,
        handover: null,
      },
      { status: 413 },
    );
  }

  let payload: WebhookPayload;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new Error("not an object");
    }
    payload = parsed as WebhookPayload;
    steps.push({
      label: "Received webhook",
      detail: "POST /api/whatsapp with a JSON body",
    });
  } catch {
    return Response.json(
      {
        steps: [{ label: "Rejected", detail: "Body was not a JSON object" }],
        reply: null,
        handover: null,
      },
      { status: 400 },
    );
  }

  const value = payload.entry?.[0]?.changes?.[0]?.value;
  const message = value?.messages?.[0];
  if (!message) {
    // WhatsApp also sends delivery and read notices. They need a 200, or it retries them.
    if (Array.isArray(value?.statuses)) {
      steps.push({
        label: "Ignored",
        detail: "Delivery or read notice, not a customer message",
      });
      return Response.json({ steps, reply: null, handover: null });
    }
    steps.push({
      label: "Rejected",
      detail: "No message found at entry[0].changes[0].value.messages[0]",
    });
    return Response.json({ steps, reply: null, handover: null }, { status: 400 });
  }

  steps.push({
    label: "Parsed message",
    detail: `from ${message.from}, id ${message.id}, timestamp ${message.timestamp}`,
  });

  const body = message.text?.body;
  if (typeof body !== "string") {
    steps.push({
      label: "Skipped",
      detail: `Message type "${message.type ?? "unknown"}" has no text.body`,
    });
    return Response.json({ steps, reply: null, handover: null });
  }

  if (body.length > MAX_MESSAGE_CHARS) {
    // No model is called for a message this long: a person reads it.
    logOutcome(mode, steps, "Message too long");
    const holding = holdingReply("english");
    steps.push({
      label: "Read text",
      detail: `"${body.slice(0, 120)}..." (${body.length} characters)`,
    });
    steps.push({
      label: "Result: handed to a person",
      detail: `Message is longer than ${MAX_MESSAGE_CHARS} characters, so no model was called. Sent the holding reply and added the conversation to the list.`,
      tone: "flag",
    });
    steps.push({ label: "Sent reply", detail: `"${holding}"` });
    return Response.json({
      steps,
      reply: holding,
      handover: { reason: `Message longer than ${MAX_MESSAGE_CHARS} characters` },
    });
  }

  steps.push({ label: "Read text", detail: `"${body}"` });

  let language = "english";
  let handoverReason: string | null = null;
  let reply: string | null = null;

  // Only names on the price list are accepted back from the page.
  const remembered = Array.isArray(payload.topic)
    ? PRICE_LIST.map((i) => i.name).filter((n) => (payload.topic as unknown[]).includes(n))
    : [];
  let topic: string[] = [];

  try {
    let answers: Parameters<typeof decide>[1] | null = null;
    let named: string[] | undefined;
    if (live) {
      const c = await classifyMessage(body);
      answers = c.answers;
      language = c.answers.language.label;
      const engineName = c.engine === "jev" ? "Jev" : "Claude";
      if (c.fallbackReason) {
        steps.push({
          label: "Used Claude instead of Jev",
          detail: `${c.fallbackReason}, so the same questions went to ${c.model} with structured output`,
        });
      }
      for (const row of ANSWER_ROWS) {
        const a = c.answers[row.name];
        steps.push({
          label: `${row.title}: ${a.label}`,
          detail: a.notSure
            ? `confidence ${a.confidence.toFixed(2)}, under ${JEV_MIN_CONFIDENCE}, so treated as not sure (best guess: ${a.bestGuess})`
            : `confidence ${a.confidence.toFixed(2)}`,
        });
      }
      steps.push({
        label: `${engineName} call finished`,
        detail: `${Math.round(c.ms)} ms, cost ${money(c.costUsd)}${
          c.inputTokens !== null ? `, ${c.inputTokens} input tokens` : ""
        }, model ${c.model}`,
      });
    } else if (gateway) {
      if (/[\u0600-\u06ff]/.test(body)) language = "arabic";
      const guard = guardReason(body);
      steps.push({
        label: "Check: code guards before any AI",
        detail: guard ? `${guard}, so no model was called` : "Nothing found",
        tone: guard ? "flag" : undefined,
      });
      if (guard) {
        handoverReason = guard;
      } else {
        const u = await understand(body, gateway);
        if (u.status === "ok") {
          language = u.language;
          steps.push({
            label: `Claude read the message: ${u.intent.label}`,
            detail:
              `${u.ms} ms, model ${UNDERSTAND_MODEL}, confidence ${u.intent.confidence.toFixed(2)}. ` +
              `Treatments named: ${u.treatments.join(", ") || "none"}. Claude writes no reply.`,
          });
          handoverReason = u.handover;
          if (!handoverReason && language === "arabic" && u.intent.bestGuess === "booking") {
            handoverReason = "Arabic booking requests go to a person";
          }
          if (!handoverReason) {
            answers = u;
            named = u.treatments.length > 0 ? u.treatments : remembered;
          }
        } else if (u.status === "unavailable") {
          steps.push({
            label: "AI not available, used keywords instead",
            detail: u.detail,
            tone: "flag",
          });
          const sorted = sortByKeywords(body);
          language = sorted.language;
          answers = sorted;
        } else {
          steps.push({ label: "Claude's answer was not usable", detail: u.detail, tone: "flag" });
          handoverReason = "The message could not be sorted";
        }
      }
    } else {
      const sorted = sortByKeywords(body);
      language = sorted.language;
      answers = sorted;
      steps.push({
        label: `Sorted by keywords: ${sorted.intent.label}`,
        detail: `No AI used, cost ${money(0)}. Language: ${language}`,
      });
    }

    const decision = answers
      ? decide(body, answers, new Date(), named)
      : { checks: [], flagged: true, reason: handoverReason ?? undefined, facts: undefined, allowed: undefined };
    steps.push(...decision.checks);

    if (decision.flagged || !decision.facts || !decision.allowed) {
      handoverReason = decision.reason ?? "Flagged for a person";
    } else if (!live) {
      const draft = writeTemplate(decision.facts, language);
      const filled = fillPlaceholders(draft, decision.facts.placeholders, language);
      const results = [filled.check, ...checkReply(filled.text, decision.allowed)];
      steps.push({
        label: "Code wrote the reply from a pre-written sentence",
        detail: `Final reply: "${filled.text}"`,
      });
      for (const r of results) {
        steps.push({
          label: `Reply check ${r.passed ? "passed" : "FAILED"}: ${r.name}`,
          detail: r.detail,
          tone: r.passed ? undefined : "flag",
        });
      }
      const failed = results.filter((r) => !r.passed);
      if (failed.length === 0) {
        reply = filled.text;
        if (decision.facts.intent === "price question") topic = decision.facts.treatments ?? [];
      } else handoverReason = `Reply check failed: ${failed.map((f) => f.name).join("; ")}`;
    } else {
      // Claude gets two tries. If a check fails the first time, it is shown what was
      // wrong and rewrites once. A second failure goes to a person.
      let retry: RetryNote | undefined;
      let totalCost = 0;
      let attempt = 1;
      try {
        for (attempt = 1; attempt <= MAX_TRIES; attempt++) {
          const tag = attempt > 1 ? " (second try)" : "";
          const written = await writeReply(body, decision.facts, retry);
          totalCost += written.costUsd;
          steps.push({
            label: `Claude wrote a reply${tag}`,
            detail:
              `${Math.round(written.ms)} ms, cost ${money(written.costUsd)}, ` +
              `${written.inputTokens} input and ${written.outputTokens} output tokens, ` +
              `model ${written.model}. Draft with placeholders: "${written.text.replace(/\n/g, " / ")}"`,
          });

          // Code types the prices, days and times into Claude's draft.
          const filled = fillPlaceholders(written.text, decision.facts.placeholders, language);
          // The checks run on exactly what the customer would read.
          const results = [filled.check, ...checkReply(filled.text, decision.allowed)];
          if (filled.check.passed) {
            steps.push({
              label: `Code filled in the facts${tag}`,
              detail: `Final reply: "${filled.text.replace(/\n/g, " / ")}"`,
            });
          }
          for (const r of results) {
            steps.push({
              label: `Reply check ${r.passed ? "passed" : "FAILED"}${tag}: ${r.name}`,
              detail: r.detail,
              tone: r.passed ? undefined : "flag",
            });
          }

          const failed = results.filter((r) => !r.passed);
          if (failed.length === 0) {
            reply = filled.text;
            break;
          }
          const problems = failed.map((f) => `${f.name}: ${f.detail}`);
          if (attempt < MAX_TRIES) {
            steps.push({
              label: "Reply rejected, asking Claude to try once more",
              detail: problems.join(" | "),
              tone: "flag",
            });
            retry = { draft: written.text, problems };
          } else {
            handoverReason = `Reply check failed twice: ${failed.map((f) => f.name).join("; ")}`;
          }
        }
      } catch (error) {
        const e = error instanceof ReplyError ? error : null;
        const usage = usageOf(error);
        if (usage) totalCost += usage.costUsd;
        steps.push({
          label: `Claude reply failed${attempt > 1 ? " (second try)" : ""}`,
          detail:
            `${e ? e.message : "Unknown error"} (after ${Math.round(e?.ms ?? 0)} ms, no retry)` +
            (usage ? `, cost ${money(usage.costUsd)}` : ""),
          tone: "flag",
        });
        handoverReason = "Claude could not write a reply";
      }
      if (attempt > 1) {
        steps.push({
          label: "Claude calls in total",
          detail: `${Math.min(attempt, MAX_TRIES)} tries, total cost ${money(totalCost)}`,
        });
      }
    }
  } catch (error) {
    const e = error instanceof ClassifyError ? error : null;
    const engineName = e?.engine === "claude" ? "Claude" : "Jev";
    steps.push({
      label: `${engineName} call failed`,
      detail: `${e ? e.message : "Unknown error"}${
        e ? ` (after ${Math.round(e.ms)} ms, no retry)` : ""
      }.`,
    });
    handoverReason = "The message could not be sorted";
  }

  logOutcome(mode, steps, reply === null ? handoverReason : null);

  if (reply === null) {
    reply = holdingReply(language, handoverReason);
    steps.push({
      label: "Result: handed to a person",
      detail: `${handoverReason}. Sent the holding reply and added the conversation to the list.`,
      tone: "flag",
    });
    steps.push({ label: "Sent reply", detail: `"${reply}"` });
    return Response.json({ steps, reply, handover: { reason: handoverReason }, topic: [] });
  }

  steps.push({ label: "Result: reply sent", detail: "Every reply check passed" });
  steps.push({ label: "Sent reply", detail: `"${reply.replace(/\n/g, " / ")}"` });
  return Response.json({ steps, reply, handover: null, topic });
}
