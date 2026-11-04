// The agent's front door. Receives WhatsApp Cloud API webhook payloads.
//
// 1. Jev sorts the message (lib/jev.ts).
// 2. The clinic rules check the facts (lib/clinic.ts).
// 3. Claude writes a reply from those facts only (lib/reply.ts).
// 4. Code checks the reply (lib/replycheck.ts). Only a reply that passes is sent.
//    Anything else gets a holding reply and goes to a person.
//
// Every step is returned so the panel can show it.

import { decide } from "@/lib/clinic";
import {
  ANSWER_ROWS,
  ClassifyError,
  JEV_MIN_CONFIDENCE,
  classifyMessage,
} from "@/lib/jev";
import { ReplyError, holdingReply, usageOf, writeReply } from "@/lib/reply";
import { checkReply, fillPlaceholders } from "@/lib/replycheck";

type Step = { label: string; detail: string; tone?: "flag" };

type IncomingText = {
  from: string;
  id: string;
  timestamp: string;
  type?: string;
  text?: { body?: string };
};

type WebhookPayload = {
  entry?: { changes?: { value?: { messages?: IncomingText[] } }[] }[];
};

const money = (n: number) => `$${n.toFixed(7)}`;

export async function POST(request: Request) {
  const steps: Step[] = [];

  let payload: WebhookPayload;
  try {
    payload = await request.json();
    steps.push({
      label: "Received webhook",
      detail: "POST /api/whatsapp with a JSON body",
    });
  } catch {
    return Response.json(
      {
        steps: [{ label: "Rejected", detail: "Body was not valid JSON" }],
        reply: null,
        handover: null,
      },
      { status: 400 },
    );
  }

  const message = payload.entry?.[0]?.changes?.[0]?.value?.messages?.[0];
  if (!message) {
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

  steps.push({ label: "Read text", detail: `"${body}"` });

  let language = "english";
  let handoverReason: string | null = null;
  let reply: string | null = null;

  try {
    const c = await classifyMessage(body);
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

    const decision = decide(body, c.answers);
    steps.push(...decision.checks);

    if (decision.flagged || !decision.facts || !decision.allowed) {
      handoverReason = decision.reason ?? "Flagged for a person";
    } else {
      try {
        const written = await writeReply(body, decision.facts);
        steps.push({
          label: "Claude wrote a reply",
          detail:
            `${Math.round(written.ms)} ms, cost ${money(written.costUsd)}, ` +
            `${written.inputTokens} input and ${written.outputTokens} output tokens, ` +
            `model ${written.model}. Draft with placeholders: "${written.text.replace(/\n/g, " / ")}"`,
        });

        // Code types the prices, days and times into Claude's draft.
        const filled = fillPlaceholders(written.text, decision.facts.placeholders, language);
        // The four checks run on exactly what the customer would read.
        const results = [filled.check, ...checkReply(filled.text, decision.allowed)];
        if (filled.check.passed) {
          steps.push({
            label: "Code filled in the facts",
            detail: `Final reply: "${filled.text.replace(/\n/g, " / ")}"`,
          });
        }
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
        } else {
          handoverReason = `Reply check failed: ${failed.map((f) => f.name).join("; ")}`;
        }
      } catch (error) {
        const e = error instanceof ReplyError ? error : null;
        const usage = usageOf(error);
        steps.push({
          label: "Claude reply failed",
          detail:
            `${e ? e.message : "Unknown error"} (after ${Math.round(e?.ms ?? 0)} ms, no retry)` +
            (usage ? `, cost ${money(usage.costUsd)}` : ""),
          tone: "flag",
        });
        handoverReason = "Claude could not write a reply";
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

  if (reply === null) {
    reply = holdingReply(language);
    steps.push({
      label: "Result: handed to a person",
      detail: `${handoverReason}. Sent the holding reply and added the conversation to the list.`,
      tone: "flag",
    });
    steps.push({ label: "Sent reply", detail: `"${reply}"` });
    return Response.json({ steps, reply, handover: { reason: handoverReason } });
  }

  steps.push({ label: "Result: reply sent", detail: "All four reply checks passed" });
  steps.push({ label: "Sent reply", detail: `"${reply.replace(/\n/g, " / ")}"` });
  return Response.json({ steps, reply, handover: null });
}
