// The agent's front door. Receives WhatsApp Cloud API webhook payloads.
// For now: it classifies the message, records the steps it took and echoes it back.

import {
  ANSWER_ROWS,
  ClassifyError,
  JEV_MIN_CONFIDENCE,
  classifyMessage,
} from "@/lib/jev";

type Step = { label: string; detail: string };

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
    return Response.json({ steps, reply: null }, { status: 400 });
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
    return Response.json({ steps, reply: null });
  }

  steps.push({ label: "Read text", detail: `"${body}"` });

  try {
    const c = await classifyMessage(body);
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
      detail: `${Math.round(c.ms)} ms, cost $${c.costUsd.toFixed(7)}${
        c.inputTokens !== null ? `, ${c.inputTokens} input tokens` : ""
      }, model ${c.model}`,
    });
  } catch (error) {
    const e = error instanceof ClassifyError ? error : null;
    const engineName = e?.engine === "claude" ? "Claude" : "Jev";
    steps.push({
      label: `${engineName} call failed`,
      detail: `${e ? e.message : "Unknown error"}${
        e ? ` (after ${Math.round(e.ms)} ms, no retry)` : ""
      }. Answers are treated as not sure.`,
    });
  }

  const reply = body;
  steps.push({
    label: "Wrote reply",
    detail: "Echo: repeated the message back (no agent yet)",
  });

  return Response.json({ steps, reply });
}
